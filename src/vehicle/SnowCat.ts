import {
  type Matrix,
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
import type { EventBus, ResetReason } from "../core/Events";
import type { DriveControls } from "../core/Input";
import { Layers, PHYSICS_DT, SURFACES, airDensity, type SurfaceId } from "../config/physics";
import { SNOW } from "../config/game";
import { GRAVITY } from "../config/physics";
import { SNOWCAT, boxInertia, suspensionRates } from "../config/snowcat";
import { WORLD } from "../config/world";
import { clamp } from "../util/noise";
import type { SnowField, ShovelEdge } from "../world/snowField";
import type { TerrainData } from "../world/terrainData";
import { SnowCatModel } from "./SnowCatModel";
import { contactForce, shovelResistance, slewToward, snowSupportedLoad, suspensionForce, trackCommand, trackDriveLimit } from "./trackModel";

/** Deepest snow a track contact looks through for the ground, m (taller than any mound). */
const MAX_SNOW_DEPTH = 3.5;

interface Contact {
  side: -1 | 1;
  /** Mount point in the vehicle frame. */
  local: Vector3;
  ray: PhysicsRaycastResult;
  /** Where the track meets the snow surface, and that surface's normal. */
  point: Vector3;
  normal: Vector3;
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
  /** Throttle stick positions, -1 … +1. */
  throttleLeft: number;
  throttleRight: number;
  /** Shovel switch: -1 lowering, 0 holding, +1 raising. */
  shovelMoving: number;
  /** Cutting edge height relative to the snow under the tracks, m. */
  shovelEdge: number;
  /** Snow carried on the shovel, m³. */
  shovelLoad: number;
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
  private controls: DriveControls = { left: 0, right: 0, shovel: 0 };
  private cmdLeft = 0;
  private cmdRight = 0;
  /** Integral of track speed error per side, m: lets the hydrostatic drive hold without creep. */
  private readonly speedIntegral: Record<-1 | 1, number> = { [-1]: 0, [1]: 0 };
  private shovelEdge: number = SNOWCAT.shovel.startEdge;
  /** Most load loose snow bears under one contact's share of the track, N. */
  private readonly bearingCap =
    (SNOW.looseBearing * SNOWCAT.tracks.width * SNOWCAT.tracks.contactLength) / SNOWCAT.tracks.contactsPerTrack;
  private targetLeft = 0;
  private targetRight = 0;
  private snow: SnowField | null = null;
  private readonly edge: ShovelEdge = { ax: 0, ay: 0, az: 0, bx: 0, by: 0, bz: 0 };
  private readonly edgeLocalA = new Vector3();
  private readonly edgeLocalB = new Vector3();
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

  constructor(scene: Scene, terrain: TerrainData, events: EventBus) {
    this.scene = scene;
    this.terrain = terrain;
    this.events = events;
    this.physics = scene.getPhysicsEngine() as PhysicsEngineV2;

    this.root = new TransformNode("snowcat", scene);
    this.root.position.copyFrom(this.spawnPosition());
    this.root.rotationQuaternion = this.groundAlignedRotation(terrain.spawn.x, terrain.spawn.z, terrain.spawn.yaw);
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
          point: new Vector3(),
          normal: new Vector3(),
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
      throttleLeft: 0,
      throttleRight: 0,
      shovelMoving: 0,
      shovelEdge: this.shovelEdge,
      shovelLoad: 0,
    };

    this.stepObserver = scene.onBeforePhysicsObservable.add(() => this.physicsStep());
  }

  /** Loose snow the tracks ride on and the shovel pushes. */
  attachSnow(field: SnowField): void {
    this.snow = field;
  }

  setControls(c: DriveControls): void {
    this.controls = c;
  }

  /** Put the machine back at the start of the run, upright and at rest. */
  resetToSpawn(reason: ResetReason = "player"): void {
    this.reset(this.spawnPosition(), this.terrain.spawn.yaw, reason);
  }

  /** Put the machine back upright at a position, at rest. */
  reset(position: Vector3, yaw: number, reason: ResetReason = "player"): void {
    this.pendingTeleport = { position: position.clone(), rotation: this.groundAlignedRotation(position.x, position.z, yaw) };
    this.cmdLeft = 0;
    this.cmdRight = 0;
    this.speedIntegral[-1] = 0;
    this.speedIntegral[1] = 0;
    this.rolledOverFor = 0;
    if (reason === "new-run") this.shovelEdge = SNOWCAT.shovel.startEdge;
    this.events.emit("vehicle:reset", { reason });
  }

  /** Per rendered frame: animation and telemetry. Physics runs separately at a fixed rate. */
  update(dt: number): void {
    const S = SNOWCAT.shovel;
    this.shovelEdge = clamp(this.shovelEdge + this.controls.shovel * S.raiseSpeed * dt, S.minEdge, S.maxEdge);
    this.model.setShovelEdge(this.shovelEdge);
    this.model.setControls(this.controls.left, this.controls.right, this.controls.shovel);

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
    t.shovelEdge = this.shovelEdge;
    t.throttleLeft = this.controls.left;
    t.throttleRight = this.controls.right;
    t.shovelMoving = this.controls.shovel;

    // Engine speed follows demand: hydrostatic pumps run the diesel up with load and stick travel.
    const E = SNOWCAT.engine;
    const demand = Math.max(Math.abs(this.controls.left), Math.abs(this.controls.right), this.controls.shovel !== 0 ? 0.3 : 0);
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
      // Shovel reach, so its ends stop against trees.
      [new Vector3(0, 1.0, 3.45), new Vector3(SNOWCAT.shovel.width, 0.9, 0.3)],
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

    // Throttles → hydrostatic track speeds, rate-limited like the pump swash plates.
    this.targetLeft = trackCommand(this.controls.left, D.maxSpeedForward, D.maxSpeedReverse);
    this.targetRight = trackCommand(this.controls.right, D.maxSpeedForward, D.maxSpeedReverse);
    this.cmdLeft = slewToward(this.cmdLeft, this.targetLeft, D.commandSlew, dt);
    this.cmdRight = slewToward(this.cmdRight, this.targetRight, D.commandSlew, dt);

    // Pass 1: suspension. Raycast each contact and work out its normal load.
    // Rays look through the snow (not in Havok) to the terrain; the snow depth there then decides
    // where the track rests.
    const reach = this.rates.restLength + SNOWCAT.suspension.droop;
    const rayLength = reach + (this.snow ? MAX_SNOW_DEPTH : 0);
    const upY = Math.max(this.up.y, 0.3);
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

      c.point.copyFrom(c.ray.hitPointWorld);
      c.normal.copyFrom(c.ray.hitNormalWorld);
      // The settled base layer carries the track like ground; loose snow above it bears only
      // up to `bearingCap` and the track sinks through the rest.
      let firmLength = c.ray.hitDistance;
      let topLength = firmLength;
      if (this.snow && this.isTerrain(c.ray.body)) {
        const depth = this.snow.depthAt(c.point.x, c.point.z);
        const firm = Math.min(depth, SNOW.baseDepth);
        // Snow is measured vertically; along the tilted ray it is depth / up.y.
        firmLength -= firm / upY;
        topLength = firmLength - (depth - firm) / upY;
        c.point.y += firm;
      }
      if (topLength > reach) continue;

      const pv = this.pointVelocity(c.point, this.tmpC);
      const closing = -Vector3.Dot(pv, this.up);
      const spring = (length: number) =>
        length > reach
          ? 0
          : suspensionForce({
              // Mount buried: the suspension is fully compressed and acts as a bump stop.
              length: Math.max(length, 0),
              closingSpeed: closing,
              restLength: this.rates.restLength,
              stiffness: this.rates.stiffness,
              damping: this.rates.damping,
            });
      const onFirm = spring(firmLength);
      c.normalForce = topLength === firmLength ? onFirm : snowSupportedLoad(spring(topLength), onFirm, this.bearingCap);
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
      // Anti-windup: stop integrating in the air, while most of the track slips, or while the
      // command is still ramping (the lag then is the ramp, not a load to hold against).
      const slipping = this.lastSliding[side] > SNOWCAT.tracks.contactsPerTrack / 2;
      const ramping = Math.abs((side < 0 ? this.targetLeft : this.targetRight) - cmd) > 1e-3;
      const frozen = sideLoad[side] === 0 || slipping || ramping;
      // The integral may trim the speed but never aim past top speed, so the cap holds even
      // when a load drops off the shovel.
      const lo = Math.max(-D.integralLimit, (-D.maxSpeedReverse - cmd) * D.integralTime);
      const hi = Math.min(D.integralLimit, Math.max(0, (D.maxSpeedForward - cmd) * D.integralTime));
      this.speedIntegral[side] = frozen ? this.speedIntegral[side] * 0.98 : clamp(I, Math.min(lo, 0), hi);
    }
    this.lastSliding[-1] = 0;
    this.lastSliding[1] = 0;
    for (const c of this.contacts) {
      if (c.normalForce <= 0) continue;
      const n = c.normal;
      const pv = this.pointVelocity(c.point, this.tmpC);

      // Track direction projected onto the ground, and the across-track axis.
      const tf = this.tmpA.copyFrom(n).scaleInPlace(-Vector3.Dot(this.fwd, n)).addInPlace(this.fwd).normalize();
      const tl = Vector3.CrossToRef(n, tf, this.tmpB).normalize();

      const surface = SURFACES[this.surfaceUnder(c.point, c.ray.body)];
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
        brake: false,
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
      this.body.applyForce(this.force, c.point);
    }

    this.shovelStep(wm, inContact > 0);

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

    // Fell off the world: put it back at the start.
    if (!this.terrain.contains(this.root.position.x, this.root.position.z) || this.root.position.y < this.terrain.minHeight - 50) {
      this.resetToSpawn("out-of-bounds");
    }
  }

  private spawnPosition(): Vector3 {
    const { x, z } = this.terrain.spawn;
    return new Vector3(x, this.terrain.heightAt(x, z) + (this.snow?.depthAt(x, z) ?? 0) + 0.3, z);
  }

  /**
   * Run the shovel over the snow for this step and push back on the machine with the weight of
   * what it carries. The edge is skipped while airborne so a jump does not dig a trench.
   */
  private shovelStep(wm: Matrix, grounded: boolean): void {
    const snow = this.snow;
    if (!snow) return;
    const S = SNOWCAT.shovel;
    this.edgeLocalA.set(-S.width / 2, this.shovelEdge, S.edgeZ);
    this.edgeLocalB.set(S.width / 2, this.shovelEdge, S.edgeZ);
    const a = Vector3.TransformCoordinatesToRef(this.edgeLocalA, wm, this.tmpA);
    const b = Vector3.TransformCoordinatesToRef(this.edgeLocalB, wm, this.tmpB);
    const e = this.edge;
    e.ax = a.x;
    e.ay = a.y;
    e.az = a.z;
    e.bx = b.x;
    e.by = b.y;
    e.bz = b.z;
    const load = grounded ? snow.shovelStep(e, SNOW.shovelCapacity).carried : snow.carried;
    this.telemetry.shovelLoad = load;
    if (load <= 0) return;

    const speed = Vector3.Dot(this.linVel, this.fwd);
    const push = shovelResistance(load * SNOW.density, speed, SNOW.pileFriction, GRAVITY);
    const at = a.addInPlace(b).scaleInPlace(0.5);
    this.body.applyForce(this.tmpC.copyFrom(this.fwd).scaleInPlace(push), at);
  }

  private isTerrain(body: PhysicsBody | undefined): boolean {
    return !!body && body.transformNode.name === "terrain";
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

