/**
 * Web Audio synthesized SFX — oscillators, filtered noise and envelopes only.
 * The AudioContext is created lazily on the first user gesture (no autoplay warnings).
 */

export type SfxName =
  | 'select'
  | 'move'
  | 'hit'
  | 'miss'
  | 'fire'
  | 'ignite'
  | 'water'
  | 'steam'
  | 'zap'
  | 'oil'
  | 'shield'
  | 'heal'
  | 'death'
  | 'phase'
  | 'victory'
  | 'defeat'
  | 'turn'
  | 'error';

export class Sfx {
  ctx: AudioContext | null = null;
  master: GainNode | null = null;
  noise: AudioBuffer | null = null;
  muted = false;
  played = 0;
  requested = 0;

  /** Must be called from a user-gesture handler. */
  unlock(): void {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') void this.ctx.resume();
      return;
    }
    const Ctor = (window as unknown as { AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext }).AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return;
    this.ctx = new Ctor();
    this.master = this.ctx.createGain();
    this.master.gain.value = this.muted ? 0 : 0.35;
    this.master.connect(this.ctx.destination);
    const len = Math.floor(this.ctx.sampleRate * 0.6);
    this.noise = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const data = this.noise.getChannelData(0);
    // deterministic LCG noise (no Math.random needed)
    let s = 1234567;
    for (let i = 0; i < len; i++) {
      s = (Math.imul(s, 1103515245) + 12345) >>> 0;
      data[i] = (s / 4294967296) * 2 - 1;
    }
  }

  setMuted(m: boolean): void {
    this.muted = m;
    if (this.master && this.ctx) this.master.gain.setTargetAtTime(m ? 0 : 0.35, this.ctx.currentTime, 0.02);
  }

  get state(): string {
    return this.ctx ? this.ctx.state : 'locked';
  }

  private tone(type: OscillatorType, f0: number, f1: number, dur: number, vol: number, delay = 0): void {
    const ctx = this.ctx as AudioContext;
    const t = ctx.currentTime + delay;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(f0, t);
    o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(this.master as GainNode);
    o.start(t);
    o.stop(t + dur + 0.05);
  }

  private burst(filterType: BiquadFilterType, freq: number, q: number, dur: number, vol: number, delay = 0, sweepTo?: number): void {
    const ctx = this.ctx as AudioContext;
    const t = ctx.currentTime + delay;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    const f = ctx.createBiquadFilter();
    f.type = filterType;
    f.frequency.setValueAtTime(freq, t);
    if (sweepTo) f.frequency.exponentialRampToValueAtTime(sweepTo, t + dur);
    f.Q.value = q;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + 0.015);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f).connect(g).connect(this.master as GainNode);
    src.start(t);
    src.stop(t + dur + 0.05);
  }

  play(name: SfxName): void {
    this.requested++;
    if (!this.ctx || !this.master || this.muted) return;
    this.played++;
    switch (name) {
      case 'select':
        this.tone('triangle', 660, 880, 0.08, 0.25);
        break;
      case 'turn':
        this.tone('sine', 440, 520, 0.12, 0.15);
        break;
      case 'move':
        this.burst('lowpass', 500, 1, 0.12, 0.25);
        break;
      case 'hit':
        this.tone('square', 220, 70, 0.12, 0.25);
        this.burst('bandpass', 1200, 2, 0.08, 0.3);
        break;
      case 'miss':
        this.burst('highpass', 3000, 1, 0.15, 0.15, 0, 6000);
        break;
      case 'fire':
        this.burst('lowpass', 900, 0.8, 0.35, 0.45, 0, 300);
        this.tone('sawtooth', 160, 60, 0.3, 0.12);
        break;
      case 'ignite':
        this.burst('bandpass', 400, 0.7, 0.7, 0.55, 0, 1800);
        this.tone('sawtooth', 90, 45, 0.6, 0.18);
        break;
      case 'water':
        this.tone('sine', 900, 300, 0.18, 0.2);
        this.burst('bandpass', 700, 3, 0.25, 0.25, 0.03, 300);
        break;
      case 'steam':
        this.burst('highpass', 2500, 0.6, 0.8, 0.3, 0, 900);
        break;
      case 'oil':
        this.tone('sine', 180, 90, 0.2, 0.25);
        this.burst('lowpass', 300, 2, 0.2, 0.2);
        break;
      case 'zap':
        this.tone('square', 1800, 120, 0.25, 0.22);
        this.tone('sawtooth', 2400, 300, 0.18, 0.15, 0.05);
        this.burst('highpass', 4000, 1, 0.25, 0.25);
        break;
      case 'shield':
        this.tone('triangle', 330, 660, 0.25, 0.22);
        this.tone('sine', 495, 990, 0.25, 0.12, 0.04);
        break;
      case 'heal':
        this.tone('sine', 523, 784, 0.3, 0.2);
        break;
      case 'death':
        this.tone('sawtooth', 300, 40, 0.6, 0.25);
        break;
      case 'phase':
        this.tone('sawtooth', 60, 220, 1.2, 0.3);
        this.burst('lowpass', 200, 1, 1.2, 0.4, 0, 2000);
        break;
      case 'victory':
        [523, 659, 784, 1046].forEach((f, i) => this.tone('triangle', f, f, 0.35, 0.22, i * 0.12));
        break;
      case 'defeat':
        [392, 330, 262, 196].forEach((f, i) => this.tone('sine', f, f * 0.98, 0.4, 0.2, i * 0.16));
        break;
      case 'error':
        this.tone('square', 140, 120, 0.12, 0.15);
        break;
    }
  }
}
