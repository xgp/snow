import {
  PhysicsBody,
  PhysicsMotionType,
  PhysicsRaycastResult,
  PhysicsShapeBox,
  PhysicsShapeContainer,
  Quaternion,
  TransformNode,
  Vector3,
  type Observer,
  type PhysicsEngineV2,
  type Scene,
} from "@babylonjs/core";
import type { EventBus } from "../core/Events";
import type { DriveControls } from "../core/Input";
import { Layers, PHYSICS_DT, SURFACES, airDensity, type SurfaceId } from "../config/physics";
import { SNOWCAT, boxInertia, suspensionRates } from "../config/snowcat";
import { WORLD } from "../config/world";
import { clamp } from "../util/noise";
import type { TerrainData } from "../world/terrainData";
import { SnowCatModel } from "./SnowCatModel";
import { contactForce, suspensionForce, trackDriveLimit, trackSpeeds } from "./trackModel";

interface Contact {
  side: -1 | 1;
  /** Mount point in the vehicle frame. */
  local: Vector3;
  ray: PhysicsRaycastResult;
  normalForce: number;
  sliding: boolean;
}

/** What the HUD and story layer can read about the vehicle each frame. */
export interface SnowCatTelemetry {
  speed: number; // m/s, signed along the heading
  trackLeft: number; // commanded belt speeds, m/s
  trackRight: number;
  rpm: number;
  engineLoad: number; // 0..1
  pitchDeg: number;
  rollDeg: number;
  headingDeg: number; // compass, 0 = north (+Z)
  elevation: number; // m above sea level
  surface: SurfaceId;
  contacts: number;
  sliding: boolean;
  bladeLift: number;
  tillerOn: boolean;
  parkingBrake: boolean;
}

/**
 * The player's groomer: one Havok rigid body carried by raycast track contacts.
 *
 * Hull and tracks have box colliders for hitting trees and buildings, but the machine rides on
 * per-contact suspension and traction forces (see trackModel.ts), computed every physics step.
 * Gravity, slope, mass, inertia and grip limits therefore act as they would on a real
 * machine: it slows climbing, holds on a hydrostatic drive, slides when grip runs out, and
 * tips over if driven across a slope that is too steep.
 */
export class SnowCat {
  readonly root: TransformNode;
  readonly body: PhysicsBody;
  readonly model: SnowCatModel;
  readonly telemetry: SnowCatTelemetry;

  private readonly scene: Scene;
  private readonly terrain: TerrainData;
  private readonly events: EventBus;
  private readonly physics: PhysicsEngineV2;
  private readonly contacts: Contact[] = [];
  private readonly rates = suspensionRates();
  private readonly comLocal = new Vector3(SNOWCAT.centerOfMass.x, SNOWCAT.centerOfMass.y, SNOWCAT.centerOfMass.z);
  private readonly stepObserver: Observer<Scene>;
  private controls: DriveControls = { throttle: 0, steer: 0, blade: 0, parkingBrake: false };
  private cmdLeft = 0;
  private cmdRight = 0;
  /** Integral of track speed error per side, m: lets the hydrostatic drive hold without creep. */
  private readonly speedIntegral: Record<-1 | 1, number> = { [-1]: 0, [1]: 0 };
  private bladeLift: number = SNOWCAT.blade.carryHeight;
  private tillerOn = false;
  /** Contacts per side that slipped in the previous step. */
  private readonly lastSliding: Record<-1 | 1, number> = { [-1]: 0, [1]: 0 };
  private rolledOverFor = 0;
  private pendingTeleport: { position: Vector3; rotation: Quaternion } | null = null;
  private lastEnginePower = 0;

  // Scratch vectors reused every step to avoid garbage.
  private readonly up = new Vector3();
  private readonly fwd = new Vector3();
  private readonly com = new Vector3();
  private readonly linVel = new Vector3();
  private readonly angVel = new Vector3();
  private readonly tmpA = new Vector3();
  private readonly tmpB = new Vector3();
  private readonly tmpC = new Vector3();
  private readonly tmpD = new Vector3();
  private readonly force = new Vector3();

  constructor(scene: Scene, terrain: TerrainData, events: EventBus, spawn: { position: Vector3; yaw: number }) {
    this.scene = scene;
    this.terrain = terrain;
    this.events = events;
    this.physics = scene.getPhysicsEngine() as PhysicsEngineV2;

    this.root = new TransformNode("snowcat", scene);
    this.root.position.copyFrom(spawn.position);
    this.root.rotationQuaternion = Quaternion.RotationYawPitchRoll(spawn.yaw, 0, 0);
    this.model = new SnowCatModel(scene, this.root);

    this.body = new PhysicsBody(this.root, PhysicsMotionType.DYNAMIC, false, scene);
    this.body.shape = this.buildCollider();
    const inertia = boxInertia();
    this.body.setMassProperties({
      mass: SNOWCAT.mass,
      centerOfMass: this.comLocal.clone(),
      // Babylon/Havok take principal moments per unit mass.
      inertia: new Vector3(inertia.x, inertia.y, inertia.z).scaleInPlace(1 / SNOWCAT.mass),
      inertiaOrientation: Quaternion.Identity(),
    });
    this.body.setLinearDamping(0);
    this.body.setAngularDamping(0.05);

    const T = SNOWCAT.tracks;
    for (const side of [-1, 1] as const) {
      for (let c = 0; c < T.contactsPerTrack; c++) {
        const z = -T.contactLength / 2 + (T.contactLength * c) / (T.contactsPerTrack - 1);
        this.contacts.push({
          side,
          local: new Vector3((side * T.gauge) / 2, SNOWCAT.suspension.mountHeight, z),
          ray: new PhysicsRaycastResult(),
          normalForce: 0,
          sliding: false,
        });
      }
    }

    this.telemetry = {
      speed: 0,
      trackLeft: 0,
      trackRight: 0,
      rpm: SNOWCAT.engine.idleRpm,
      engineLoad: 0,
      pitchDeg: 0,
      rollDeg: 0,
      headingDeg: 0,
      elevation: 0,
      surface: "groomed",
      contacts: 0,
      sliding: false,
      bladeLift: this.bladeLift,
      tillerOn: false,
      parkingBrake: false,
    };

    this.stepObserver = scene.onBeforePhysicsObservable.add(() => this.physicsStep());
  }

  setControls(c: DriveControls): void {
    this.controls = c;
  }

  toggleTiller(): void {
    this.tillerOn = !this.tillerOn;
    this.events.emit("tiller:toggled", { on: this.tillerOn });
  }

  /** Put the machine back upright at a position, at rest. */
  reset(position: Vector3, yaw: number, reason: "player" | "rollover" | "out-of-bounds" = "player"): void {
    this.pendingTeleport = { position: position.clone(), rotation: this.groundAlignedRotation(position.x, position.z, yaw) };
    this.cmdLeft = 0;
    this.cmdRight = 0;
    this.speedIntegral[-1] = 0;
    this.speedIntegral[1] = 0;
    this.rolledOverFor = 0;
    this.events.emit("vehicle:reset", { reason });
  }

  /** Per rendered frame: animation and telemetry. Physics runs separately at a fixed rate. */
  update(dt: number): void {
    const B = SNOWCAT.blade;
    this.bladeLift = clamp(this.bladeLift + this.controls.blade * B.raiseSpeed * dt, 0, B.travel);
    this.model.setBladeLift(this.bladeLift);
    if (this.tillerOn) this.model.spinTiller(dt * 2 * Math.PI * 14); // ~840 rpm drum

    const t = this.telemetry;
    const wm = this.root.getWorldMatrix();
    const fwd = Vector3.TransformNormalToRef(Vector3.Forward(), wm, this.tmpA).normalize();
    const right = Vector3.TransformNormalToRef(Vector3.Right(), wm, this.tmpB).normalize();
    const deg = 180 / Math.PI;
    t.pitchDeg = Math.asin(clamp(fwd.y, -1, 1)) * deg; // nose up positive
    t.rollDeg = -Math.asin(clamp(right.y, -1, 1)) * deg; // right side down positive
    t.headingDeg = ((Math.atan2(fwd.x, fwd.z) * deg) % 360 + 360) % 360;
    t.elevation = WORLD.baseElevation + this.root.position.y;
    t.surface = this.terrain.surfaceAt(this.root.position.x, this.root.position.z);
    t.bladeLift = this.bladeLift;
    t.tillerOn = this.tillerOn;
    t.parkingBrake = this.controls.parkingBrake;

    // Engine speed follows demand: hydrostatic pumps run the diesel up with load and stick travel.
    const E = SNOWCAT.engine;
    const demand = Math.max(Math.abs(this.controls.throttle), Math.abs(this.controls.steer) * 0.6, this.tillerOn ? 0.45 : 0);
    t.engineLoad = clamp(this.lastEnginePower / E.power, 0, 1);
    const targetRpm = E.idleRpm + (E.ratedRpm - E.idleRpm) * clamp(demand * 0.85 + t.engineLoad * 0.3, 0, 1);
    t.rpm += (targetRpm - t.rpm) * Math.min(1, dt * 3);

    // Roll-over watch.
    if (this.up.y < Math.cos((65 * Math.PI) / 180)) {
      this.rolledOverFor += dt;
      if (this.rolledOverFor > 2 && this.rolledOverFor - dt <= 2) {
        this.events.emit("vehicle:rollover", { rollDeg: t.rollDeg, pitchDeg: t.pitchDeg });
      }
    } else {
      this.rolledOverFor = 0;
    }
  }

  dispose(): void {
    this.scene.onBeforePhysicsObservable.remove(this.stepObserver);
    this.body.dispose();
    this.root.dispose();
  }

  private buildCollider(): PhysicsShapeContainer {
    const scene = this.scene;
    const T = SNOWCAT.tracks;
    const container = new PhysicsShapeContainer(scene);
    const parts: [Vector3, Vector3][] = [
      // Chassis and cab: bottom sits well above the ground at rest.
      [new Vector3(0, 1.45, 0.1), new Vector3(2.3, 1.7, 5.2)],
      [new Vector3(0, 2.3, 0.22), new Vector3(2.4, 1.5, 2.0)],
      // Track bodies act as bump stops if the suspension bottoms out.
      [new Vector3(-T.gauge / 2, 0.62, 0), new Vector3(T.width, 0.6, T.contactLength + 0.6)],
      [new Vector3(T.gauge / 2, 0.62, 0), new Vector3(T.width, 0.6, T.contactLength + 0.6)],
      // Blade and tiller reach.
      [new Vector3(0, 1.0, 3.45), new Vector3(5.4, 0.9, 0.3)],
      [new Vector3(0, 0.75, -3.1), new Vector3(4.6, 0.6, 1.0)],
    ];
    for (const [center, extents] of parts) {
      const shape = new PhysicsShapeBox(center, Quaternion.Identity(), extents, scene);
      shape.filterMembershipMask = Layers.VEHICLE;
      shape.filterCollideMask = Layers.TERRAIN | Layers.OBSTACLE;
      shape.material = { friction: 0.3, restitution: 0.02 };
      container.addChild(shape);
    }
    container.filterMembershipMask = Layers.VEHICLE;
    container.filterCollideMask = Layers.TERRAIN | Layers.OBSTACLE;
    return container;
  }

  private physicsStep(): void {
    if (this.pendingTeleport) {
      this.teleport(this.pendingTeleport.position, this.pendingTeleport.rotation);
      this.pendingTeleport = null;
      return;
    }

    const dt = PHYSICS_DT;
    const D = SNOWCAT.drive;
    const wm = this.root.computeWorldMatrix(true);
    Vector3.TransformNormalToRef(Vector3.UpReadOnly, wm, this.up);
    this.up.normalize();
    Vector3.TransformNormalToRef(Vector3.Forward(), wm, this.fwd);
    this.fwd.normalize();
    Vector3.TransformCoordinatesToRef(this.comLocal, wm, this.com);
    this.body.getLinearVelocityToRef(this.linVel);
    this.body.getAngularVelocityToRef(this.angVel);

    // Joystick → hydrostatic track speeds, rate-limited like the pump swash plates.
    const target = trackSpeeds(this.controls.throttle, this.controls.steer, D.maxSpeedForward, D.maxSpeedReverse, D.maxSteerSpeed);
    const slew = D.commandSlew * dt;
    this.cmdLeft += clamp(target.left - this.cmdLeft, -slew, slew);
    this.cmdRight += clamp(target.right - this.cmdRight, -slew, slew);

    // Pass 1: suspension. Raycast each contact and work out its normal load.
    const rayLength = this.rates.restLength + SNOWCAT.suspension.droop;
    let inContact = 0;
    const sideLoad = { [-1]: 0, [1]: 0 } as Record<-1 | 1, number>;
    const sideSpeed = { [-1]: 0, [1]: 0 } as Record<-1 | 1, number>;
    for (const c of this.contacts) {
      const from = Vector3.TransformCoordinatesToRef(c.local, wm, this.tmpA);
      const to = this.tmpB.copyFrom(this.up).scaleInPlace(-rayLength).addInPlace(from);
      this.physics.raycastToRef(from, to, c.ray, {
        membership: Layers.QUERY,
        collideWith: Layers.TERRAIN | Layers.OBSTACLE,
        ignoreBody: this.body,
      });
      c.normalForce = 0;
      c.sliding = false;
      if (!c.ray.hasHit) continue;

      const pv = this.pointVelocity(c.ray.hitPointWorld, this.tmpC);
      const closing = -Vector3.Dot(pv, this.up);
      c.normalForce = suspensionForce({
        length: c.ray.hitDistance,
        closingSpeed: closing,
        restLength: this.rates.restLength,
        stiffness: this.rates.stiffness,
        damping: this.rates.damping,
      });
      if (c.normalForce > 0) {
        inContact++;
        sideLoad[c.side] += c.normalForce;
        sideSpeed[c.side] += Vector3.Dot(pv, this.fwd) * c.normalForce;
      }
    }

    // Pass 2: traction. Share each track's drive limit across its contacts by load.
    const massShare = inContact > 0 ? SNOWCAT.mass / inContact : 0;
    let anySliding = false;
    let power = 0;
    for (const side of [-1, 1] as const) {
      sideSpeed[side] = sideLoad[side] > 0 ? sideSpeed[side] / sideLoad[side] : 0;
      const cmd = side < 0 ? this.cmdLeft : this.cmdRight;
      const I = this.speedIntegral[side] + (cmd - sideSpeed[side]) * dt;
      // Anti-windup: stop integrating in the air, on the brake, or while most of the track slips.
      const slipping = this.lastSliding[side] > SNOWCAT.tracks.contactsPerTrack / 2;
      const frozen = sideLoad[side] === 0 || this.controls.parkingBrake || slipping;
      this.speedIntegral[side] = frozen ? this.speedIntegral[side] * 0.98 : clamp(I, -D.integralLimit, D.integralLimit);
    }
    this.lastSliding[-1] = 0;
    this.lastSliding[1] = 0;
    for (const c of this.contacts) {
      if (c.normalForce <= 0) continue;
      const n = c.ray.hitNormalWorld;
      const pv = this.pointVelocity(c.ray.hitPointWorld, this.tmpC);

      // Track direction projected onto the ground, and the across-track axis.
      const tf = this.tmpA.copyFrom(n).scaleInPlace(-Vector3.Dot(this.fwd, n)).addInPlace(this.fwd).normalize();
      const tl = Vector3.CrossToRef(n, tf, this.tmpB).normalize();

      const surface = SURFACES[this.surfaceUnder(c.ray.hitPointWorld, c.ray.body)];
      const cmd = c.side < 0 ? this.cmdLeft : this.cmdRight;
      const sideLimit = trackDriveLimit(D.maxTractiveForce, SNOWCAT.engine.power, sideSpeed[c.side]);
      const f = contactForce({
        normalForce: c.normalForce,
        vLong: Vector3.Dot(pv, tf),
        vLat: Vector3.Dot(pv, tl),
        commandedSpeed: cmd,
        speedIntegral: this.speedIntegral[c.side],
        massShare,
        driveLimit: (sideLimit * c.normalForce) / sideLoad[c.side],
        brake: this.controls.parkingBrake,
        surface,
        speedResponse: D.speedResponse,
        integralTime: D.integralTime,
        lateralResponse: D.lateralResponse,
      });
      c.sliding = f.sliding;
      if (f.sliding) this.lastSliding[c.side]++;
      anySliding ||= f.sliding;
      power += Math.abs(f.long * cmd);

      this.force.copyFrom(this.up).scaleInPlace(c.normalForce);
      this.force.addInPlace(tf.scaleInPlace(f.long));
      this.force.addInPlace(tl.scaleInPlace(f.lat));
      this.body.applyForce(this.force, c.ray.hitPointWorld);
    }

    // Aerodynamic drag: small at groomer speeds but it is physics, so it is here.
    const speed = this.linVel.length();
    if (speed > 0.01) {
      const rho = airDensity(WORLD.baseElevation + this.root.position.y);
      const drag = 0.5 * rho * SNOWCAT.aero.dragCoefficient * SNOWCAT.aero.frontalArea * speed;
      this.body.applyForce(this.tmpD.copyFrom(this.linVel).scaleInPlace(-drag), this.com);
    }

    this.lastEnginePower = power;
    const t = this.telemetry;
    t.speed = Vector3.Dot(this.linVel, this.fwd);
    t.trackLeft = this.cmdLeft;
    t.trackRight = this.cmdRight;
    t.contacts = inContact;
    t.sliding = anySliding;

    // Fell off the world: put it back at the base.
    if (!this.terrain.contains(this.root.position.x, this.root.position.z) || this.root.position.y < this.terrain.minHeight - 50) {
      const b = this.terrain.base;
      this.reset(new Vector3(b.x, b.y + 0.3, b.z), 0, "out-of-bounds");
    }
  }

  /** Velocity of a world point fixed to the body: v + ω × r. */
  private pointVelocity(point: Vector3, out: Vector3): Vector3 {
    const r = this.tmpD.copyFrom(point).subtractInPlace(this.com);
    Vector3.CrossToRef(this.angVel, r, out);
    return out.addInPlace(this.linVel);
  }

  private surfaceUnder(point: Vector3, body: PhysicsBody | undefined): SurfaceId {
    if (!body || body.transformNode.name === "terrain") return this.terrain.surfaceAt(point.x, point.z);
    return "rock";
  }

  /** Orientation that sits the machine flat on the terrain, heading `yaw` (radians from +Z). */
  private groundAlignedRotation(x: number, z: number, yaw: number): Quaternion {
    const n = this.terrain.normalAt(x, z);
    const up = new Vector3(n.x, n.y, n.z);
    const heading = new Vector3(Math.sin(yaw), 0, Math.cos(yaw));
    const forward = heading.subtract(up.scale(Vector3.Dot(heading, up))).normalize();
    const right = Vector3.Cross(up, forward).normalize();
    return Quaternion.RotationQuaternionFromAxis(right, up, forward);
  }

  private teleport(position: Vector3, rotation: Quaternion): void {
    this.body.disablePreStep = false;
    this.root.position.copyFrom(position);
    this.root.rotationQuaternion!.copyFrom(rotation);
    this.body.setLinearVelocity(Vector3.Zero());
    this.body.setAngularVelocity(Vector3.Zero());
    // Let Havok take the new transform this step, then hand control back to the simulation.
    this.scene.onAfterPhysicsObservable.addOnce(() => {
      this.body.disablePreStep = true;
    });
  }
}

