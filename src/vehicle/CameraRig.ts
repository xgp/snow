import { ArcRotateCamera, Quaternion, UniversalCamera, Vector3, type Camera, type Scene, type TransformNode } from "@babylonjs/core";
import { SNOWCAT } from "../config/snowcat";
import { clamp } from "../util/noise";

/**
 * First-person driver's view, plus an orbit camera for debugging.
 *
 * The driver's head is attached to the cab, so the view pitches and rolls with the machine.
 * It also sways against acceleration (the body is pushed back when the cat lurches forward)
 * and shakes slightly with engine vibration, which sells the sense of sitting in ten tonnes of
 * diesel machinery.
 */
export class CameraRig {
  readonly cockpit: UniversalCamera;
  readonly chase: ArcRotateCamera;
  private readonly scene: Scene;
  private readonly vehicle: TransformNode;
  private yaw = 0;
  /** Looking a little down, so the shovel and the controls at the bottom of the view show. */
  private pitch = 0.2;
  private readonly eye = new Vector3(SNOWCAT.driverEye.x, SNOWCAT.driverEye.y, SNOWCAT.driverEye.z);
  private readonly sway = new Vector3();
  private readonly lastVel = new Vector3();
  private shakeTime = 0;

  constructor(scene: Scene, vehicle: TransformNode, canvas: HTMLCanvasElement) {
    this.scene = scene;
    this.vehicle = vehicle;

    this.cockpit = new UniversalCamera("cockpit", this.eye.clone(), scene);
    this.cockpit.parent = vehicle;
    this.cockpit.inputs.clear();
    this.cockpit.minZ = 0.05;
    this.cockpit.maxZ = 12000;
    this.cockpit.fov = 1.1; // vertical, ≈ 63°
    this.cockpit.rotationQuaternion = Quaternion.Identity();

    this.chase = new ArcRotateCamera("chase", -Math.PI / 2, 1.2, 18, vehicle.position, scene);
    this.chase.lowerRadiusLimit = 6;
    this.chase.upperRadiusLimit = 120;
    this.chase.minZ = 0.1;
    this.chase.maxZ = 12000;
    this.chase.attachControl(canvas, true);
    this.chase.inputs.removeByType("ArcRotateCameraKeyboardMoveInput");

    scene.activeCamera = this.cockpit;
  }

  get isFirstPerson(): boolean {
    return this.scene.activeCamera === this.cockpit;
  }

  toggle(): Camera {
    this.scene.activeCamera = this.isFirstPerson ? this.chase : this.cockpit;
    return this.scene.activeCamera;
  }

  /**
   * @param look mouse/stick delta in radians
   * @param velocity vehicle linear velocity, world frame
   * @param rpm engine speed, for vibration
   */
  update(dt: number, look: { yaw: number; pitch: number }, velocity: Vector3, rpm: number): void {
    this.chase.target.copyFrom(this.vehicle.position);
    if (!this.isFirstPerson || dt <= 0) return;

    // Head turn limits: a seated driver can look over a shoulder but not behind.
    this.yaw = clamp(this.yaw + look.yaw, -2.0, 2.0);
    this.pitch = clamp(this.pitch + look.pitch, -1.0, 0.9);
    Quaternion.RotationYawPitchRollToRef(this.yaw, this.pitch, 0, this.cockpit.rotationQuaternion!);

    // Acceleration in the vehicle frame pushes the head the other way, critically damped.
    const accel = velocity.subtract(this.lastVel).scaleInPlace(1 / dt);
    this.lastVel.copyFrom(velocity);
    const inv = this.vehicle.getWorldMatrix().clone().invert();
    const localAccel = Vector3.TransformNormal(accel, inv);
    const targetSway = localAccel.scaleInPlace(-0.006);
    targetSway.x = clamp(targetSway.x, -0.06, 0.06);
    targetSway.y = clamp(targetSway.y, -0.04, 0.04);
    targetSway.z = clamp(targetSway.z, -0.06, 0.06);
    this.sway.addInPlace(targetSway.subtract(this.sway).scaleInPlace(Math.min(1, dt * 6)));

    // Diesel vibration: a few millimetres at firing frequency, more under load.
    this.shakeTime += dt;
    const firingHz = (rpm / 60) * (SNOWCAT.engine.cylinders / 2);
    const amp = 0.0012 + 0.0008 * (rpm / SNOWCAT.engine.ratedRpm);
    const shakeY = Math.sin(this.shakeTime * firingHz * 2 * Math.PI) * amp;
    const shakeX = Math.sin(this.shakeTime * firingHz * 1.3 * Math.PI) * amp * 0.5;

    this.cockpit.position.set(this.eye.x + this.sway.x + shakeX, this.eye.y + this.sway.y + shakeY, this.eye.z + this.sway.z);
  }
}
