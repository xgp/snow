import { SNOWCAT } from "../config/snowcat";

/**
 * Synthesised diesel engine and track noise, so the game has sound before real recordings
 * exist. Replace with sampled audio (public/assets/audio) when available; keep the same
 * `update(rpm, load, speed)` interface.
 *
 * Browsers only allow audio after a user gesture, so call `start()` from a click handler.
 */
export class EngineAudio {
  private ctx: AudioContext | null = null;
  private firing: OscillatorNode | null = null;
  private sub: OscillatorNode | null = null;
  private engineGain: GainNode | null = null;
  private filter: BiquadFilterNode | null = null;
  private trackGain: GainNode | null = null;
  private master: GainNode | null = null;

  start(): void {
    if (this.ctx) {
      void this.ctx.resume();
      return;
    }
    const ctx = new AudioContext();
    this.ctx = ctx;
    this.master = ctx.createGain();
    this.master.gain.value = 0.35;
    this.master.connect(ctx.destination);

    // Engine: firing pulses (sawtooth) plus a sub-harmonic, through a low-pass "exhaust".
    this.filter = ctx.createBiquadFilter();
    this.filter.type = "lowpass";
    this.filter.Q.value = 2;
    this.engineGain = ctx.createGain();
    this.engineGain.gain.value = 0.25;
    this.firing = ctx.createOscillator();
    this.firing.type = "sawtooth";
    this.sub = ctx.createOscillator();
    this.sub.type = "triangle";
    this.firing.connect(this.filter);
    this.sub.connect(this.filter);
    this.filter.connect(this.engineGain).connect(this.master);
    this.firing.start();
    this.sub.start();

    // Tracks: filtered noise whose level follows ground speed.
    const noise = ctx.createBufferSource();
    const buf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const data = buf.getChannelData(0);
    let brown = 0;
    for (let i = 0; i < data.length; i++) {
      brown = (brown + 0.02 * (Math.random() * 2 - 1)) / 1.02;
      data[i] = brown * 3.5;
    }
    noise.buffer = buf;
    noise.loop = true;
    const trackFilter = ctx.createBiquadFilter();
    trackFilter.type = "bandpass";
    trackFilter.frequency.value = 180;
    this.trackGain = ctx.createGain();
    this.trackGain.gain.value = 0;
    noise.connect(trackFilter).connect(this.trackGain).connect(this.master);
    noise.start();
  }

  update(rpm: number, load: number, speed: number): void {
    if (!this.ctx || !this.firing || !this.sub || !this.filter || !this.engineGain || !this.trackGain) return;
    const t = this.ctx.currentTime;
    const firingHz = (rpm / 60) * (SNOWCAT.engine.cylinders / 2);
    this.firing.frequency.setTargetAtTime(firingHz, t, 0.05);
    this.sub.frequency.setTargetAtTime(firingHz / 2, t, 0.05);
    this.filter.frequency.setTargetAtTime(220 + 900 * load + rpm * 0.15, t, 0.08);
    this.engineGain.gain.setTargetAtTime(0.18 + 0.2 * load, t, 0.1);
    this.trackGain.gain.setTargetAtTime(Math.min(1, Math.abs(speed) / 5) * 0.5, t, 0.1);
  }

  suspend(): void {
    void this.ctx?.suspend();
  }
}
