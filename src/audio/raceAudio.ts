export interface AudioVolumes {
  master: number;
  engine: number;
  effects: number;
}

export interface AudioFrame {
  rpm: number;
  redline: number;
  throttle: number;
  gear: number;
  speedMs: number;
  slip: number;
  colliding: boolean;
  weather: "dry" | "rain" | "snow";
  listener: { x: number; z: number; yaw: number };
  opponents: Array<{ id: string; x: number; z: number; rpm: number; speedMs: number }>;
}

export function engineFrequency(rpm: number): number {
  return 42 + Math.max(0, rpm) * 0.085;
}

export function engineGain(rpm: number, throttle: number, redline: number): number {
  const rev = Math.min(1, rpm / Math.max(1, redline));
  return 0.04 + rev * 0.08 + throttle * 0.07;
}

export function engineOutputGain(rpm: number, throttle: number, redline: number, engineVolume: number): number {
  return engineGain(rpm, throttle, redline) * clamp01(engineVolume);
}

export function slipGain(slip: number, speedMs: number): number {
  if (speedMs < 4 || slip < 0.18) return 0;
  return Math.min(0.22, (slip - 0.18) * 0.35);
}

export class RaceAudio {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private engineGainNode: GainNode | null = null;
  private effectsGain: GainNode | null = null;
  private engineOsc: OscillatorNode | null = null;
  private engineHarmonic: OscillatorNode | null = null;
  private wind: AudioBufferSourceNode | null = null;
  private windGain: GainNode | null = null;
  private rain: AudioBufferSourceNode | null = null;
  private rainGain: GainNode | null = null;
  private squeal: OscillatorNode | null = null;
  private squealGain: GainNode | null = null;
  private opponents = new Map<string, { osc: OscillatorNode; gain: GainNode; pan: StereoPannerNode }>();
  private lastGear = 1;
  private lastCollide = false;
  private volumes: AudioVolumes = { master: 0.8, engine: 0.7, effects: 0.65 };
  started = false;
  muted = false;
  lastShift = 0;
  lastCollision = 0;
  private muteRequested = false;

  setVolumes(volumes: AudioVolumes): void {
    this.volumes = {
      master: clamp01(volumes.master),
      engine: clamp01(volumes.engine),
      effects: clamp01(volumes.effects),
    };
    this.applyVolumes();
  }

  volumesNow(): AudioVolumes {
    return { ...this.volumes };
  }

  silence(): void {
    this.muteRequested = true;
    this.muted = true;
    if (this.master) this.master.gain.value = 0;
    if (this.engineGainNode) this.engineGainNode.gain.value = 0;
    if (this.effectsGain) this.effectsGain.gain.value = 0;
    if (this.windGain) this.windGain.gain.value = 0;
    if (this.rainGain) this.rainGain.gain.value = 0;
    if (this.squealGain) this.squealGain.gain.value = 0;
    if (this.ctx && this.ctx.state === "running") void this.ctx.suspend();
  }

  async start(): Promise<void> {
    this.muteRequested = false;
    this.muted = false;
    if (this.started) {
      this.applyVolumes();
      if (this.ctx?.state === "suspended") await this.ctx.resume();
      if (this.muteRequested) this.silence();
      return;
    }
    const Ctor = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return;
    this.ctx = new Ctor();
    this.master = this.ctx.createGain();
    this.engineGainNode = this.ctx.createGain();
    this.effectsGain = this.ctx.createGain();
    this.master.connect(this.ctx.destination);
    this.engineGainNode.connect(this.master);
    this.effectsGain.connect(this.master);

    this.engineOsc = this.ctx.createOscillator();
    this.engineOsc.type = "sawtooth";
    this.engineHarmonic = this.ctx.createOscillator();
    this.engineHarmonic.type = "square";
    const harmonicGain = this.ctx.createGain();
    harmonicGain.gain.value = 0.28;
    this.engineOsc.connect(this.engineGainNode);
    this.engineHarmonic.connect(harmonicGain);
    harmonicGain.connect(this.engineGainNode);
    this.engineOsc.start();
    this.engineHarmonic.start();

    this.windGain = this.ctx.createGain();
    this.windGain.gain.value = 0;
    this.wind = noiseSource(this.ctx);
    this.wind.connect(this.windGain);
    this.windGain.connect(this.effectsGain);
    this.wind.start();

    this.rainGain = this.ctx.createGain();
    this.rainGain.gain.value = 0;
    this.rain = noiseSource(this.ctx);
    const rainFilter = this.ctx.createBiquadFilter();
    rainFilter.type = "highpass";
    rainFilter.frequency.value = 900;
    this.rain.connect(rainFilter);
    rainFilter.connect(this.rainGain);
    this.rainGain.connect(this.effectsGain);
    this.rain.start();

    this.squeal = this.ctx.createOscillator();
    this.squeal.type = "triangle";
    this.squeal.frequency.value = 740;
    this.squealGain = this.ctx.createGain();
    this.squealGain.gain.value = 0;
    this.squeal.connect(this.squealGain);
    this.squealGain.connect(this.effectsGain);
    this.squeal.start();

    this.applyVolumes();
    this.started = true;
    if (this.ctx.state === "suspended") await this.ctx.resume();
    if (this.muteRequested) this.silence();
  }

  update(frame: AudioFrame): void {
    if (this.muted || !this.ctx || !this.engineOsc || !this.engineHarmonic || !this.engineGainNode) return;
    const now = this.ctx.currentTime;
    const freq = engineFrequency(frame.rpm);
    this.engineOsc.frequency.setTargetAtTime(freq, now, 0.04);
    this.engineHarmonic.frequency.setTargetAtTime(freq * 2.01, now, 0.04);
    this.engineGainNode.gain.setTargetAtTime(
      engineOutputGain(frame.rpm, frame.throttle, frame.redline, this.volumes.engine),
      now,
      0.05,
    );

    if (frame.gear !== this.lastGear) {
      this.chirp(180, 0.05, 0.12);
      this.lastShift = frame.gear;
      this.lastGear = frame.gear;
    }
    if (frame.colliding && !this.lastCollide) {
      this.chirp(90, 0.12, 0.18);
      this.lastCollision += 1;
    }
    this.lastCollide = frame.colliding;

    if (this.windGain) this.windGain.gain.setTargetAtTime(Math.min(0.16, frame.speedMs / 220), now, 0.08);
    if (this.rainGain) {
      const rain = frame.weather === "rain" ? 0.09 : frame.weather === "snow" ? 0.03 : 0;
      this.rainGain.gain.setTargetAtTime(rain, now, 0.12);
    }
    if (this.squeal && this.squealGain) {
      this.squeal.frequency.setTargetAtTime(620 + frame.slip * 280, now, 0.05);
      this.squealGain.gain.setTargetAtTime(slipGain(frame.slip, frame.speedMs), now, 0.05);
    }
    this.updateOpponents(frame);
  }

  private updateOpponents(frame: AudioFrame): void {
    if (!this.ctx || !this.effectsGain) return;
    const seen = new Set<string>();
    for (const opponent of frame.opponents) {
      seen.add(opponent.id);
      let voice = this.opponents.get(opponent.id);
      if (!voice) {
        const osc = this.ctx.createOscillator();
        osc.type = "sawtooth";
        const gain = this.ctx.createGain();
        const pan = this.ctx.createStereoPanner();
        osc.connect(gain);
        gain.connect(pan);
        pan.connect(this.effectsGain);
        osc.start();
        voice = { osc, gain, pan };
        this.opponents.set(opponent.id, voice);
      }
      const dx = opponent.x - frame.listener.x;
      const dz = opponent.z - frame.listener.z;
      const dist = Math.hypot(dx, dz);
      const right = dx * Math.cos(frame.listener.yaw) - dz * Math.sin(frame.listener.yaw);
      const pan = Math.max(-1, Math.min(1, right / 18));
      const gain = dist > 70 ? 0 : Math.max(0, 0.05 * (1 - dist / 70));
      const now = this.ctx.currentTime;
      voice.osc.frequency.setTargetAtTime(engineFrequency(opponent.rpm) * 0.92, now, 0.06);
      voice.gain.gain.setTargetAtTime(gain, now, 0.08);
      voice.pan.pan.setTargetAtTime(pan, now, 0.08);
    }
    for (const [id, voice] of this.opponents) {
      if (seen.has(id)) continue;
      voice.osc.stop();
      voice.gain.disconnect();
      this.opponents.delete(id);
    }
  }

  private chirp(freq: number, duration: number, gainValue: number): void {
    if (!this.ctx || !this.effectsGain) return;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.frequency.value = freq;
    gain.gain.value = gainValue;
    osc.connect(gain);
    gain.connect(this.effectsGain);
    osc.start();
    gain.gain.exponentialRampToValueAtTime(0.0001, this.ctx.currentTime + duration);
    osc.stop(this.ctx.currentTime + duration + 0.02);
  }

  private applyVolumes(): void {
    if (this.master) this.master.gain.value = this.volumes.master;
    if (this.engineGainNode) this.engineGainNode.gain.value = 0.05 * this.volumes.engine;
    if (this.effectsGain) this.effectsGain.gain.value = this.volumes.effects;
  }
}

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

function noiseSource(ctx: AudioContext): AudioBufferSourceNode {
  const buffer = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  const source = ctx.createBufferSource();
  source.buffer = buffer;
  source.loop = true;
  return source;
}
