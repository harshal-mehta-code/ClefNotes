/**
 * The sound: voices built from oscillators, a mixing desk with a channel to each part, and a little
 * room round it all. Knows nothing of music; it is told what to sound, when, and for how long.
 */
import { INSTRUMENTS, noiseBuffer, periodicWave, type InstrumentId, type InstrumentPreset } from './instruments';

interface Voice {
  nodes: AudioScheduledSourceNode[];
  amp: GainNode;
  ends: number;
}

class Engine {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private room!: GainNode;
  private meter!: AnalyserNode;
  private channels = new Map<string, GainNode>();
  private levels = new Map<string, number>();
  private live: Voice[] = [];
  private volume = 0.85;
  /** Semitones everything is moved by, for a singer who needs another key. */
  transpose = 0;

  /** Must first be reached from a tap or a key, or browsers will not make a sound. */
  async ensure(): Promise<AudioContext> {
    if (!this.ctx) {
      const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new Ctor({ latencyHint: 'interactive' });
      this.ctx = ctx;
      // An iPhone on silent mutes web audio unless it is declared to be playback, which looks
      // exactly like a broken app.
      const session = (navigator as Navigator & { audioSession?: { type: string } }).audioSession;
      if (session) {
        try {
          session.type = 'playback';
        } catch {
          /* older Safari has no say in it */
        }
      }
      this.master = ctx.createGain();
      this.master.gain.value = this.volume;
      // Eight parts at once must not clip.
      const limit = ctx.createDynamicsCompressor();
      limit.threshold.value = -14;
      limit.knee.value = 12;
      limit.ratio.value = 5;
      limit.attack.value = 0.004;
      limit.release.value = 0.18;
      this.meter = ctx.createAnalyser();
      this.meter.fftSize = 2048;
      this.master.connect(limit).connect(this.meter).connect(ctx.destination);
      this.room = ctx.createGain();
      this.room.gain.value = 0.16;
      const hall = ctx.createConvolver();
      hall.buffer = roomSound(ctx);
      this.room.connect(hall).connect(this.master);
    }
    if (this.ctx.state !== 'running') await this.ctx.resume();
    return this.ctx;
  }

  get now(): number {
    return this.ctx?.currentTime ?? 0;
  }
  /** How long after it is asked for a sound reaches the ear. */
  get latency(): number {
    return (this.ctx?.outputLatency || this.ctx?.baseLatency) ?? 0;
  }

  setVolume(v: number) {
    this.volume = v;
    if (this.ctx) this.master.gain.setTargetAtTime(v, this.ctx.currentTime, 0.02);
  }

  setLevel(channel: string, v: number) {
    this.levels.set(channel, v);
    const g = this.channels.get(channel);
    if (g && this.ctx) g.gain.setTargetAtTime(v, this.ctx.currentTime, 0.03);
  }
  level(channel: string): number {
    return this.levels.get(channel) ?? 1;
  }

  private channel(name: string): GainNode {
    let g = this.channels.get(name);
    if (!g) {
      g = this.ctx!.createGain();
      g.gain.value = this.level(name);
      g.connect(this.master);
      g.connect(this.room);
      this.channels.set(name, g);
    }
    return g;
  }

  /** Sound a pitch. `when` is on the audio clock; anything already past starts at once. */
  note(midi: number, when: number, dur: number, instrument: InstrumentId, channel: string, strength = 1) {
    const ctx = this.ctx;
    if (!ctx) return;
    this.live = this.live.filter((v) => v.ends > ctx.currentTime);
    this.live.push(this.voice(ctx, INSTRUMENTS[instrument] ?? INSTRUMENTS.piano, 440 * 2 ** ((midi + this.transpose - 69) / 12), Math.max(when, ctx.currentTime + 0.003), dur, this.channel(channel), strength));
  }

  /** One note, now, in answer to a tap. */
  async tap(midi: number, instrument: InstrumentId, dur = 1) {
    await this.ensure();
    this.note(midi, 0, dur, instrument, 'tap');
  }

  click(when: number, strong: boolean) {
    const ctx = this.ctx;
    if (!ctx) return;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.frequency.value = strong ? 1760 : 1175;
    g.gain.setValueAtTime(strong ? 0.34 : 0.2, when);
    g.gain.exponentialRampToValueAtTime(0.0005, when + 0.05);
    o.connect(g).connect(this.master);
    o.start(when);
    o.stop(when + 0.06);
    this.live.push({ nodes: [o], amp: g, ends: when + 0.06 });
  }

  /** Let go of everything, including what has been promised but not yet heard. */
  hush() {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    for (const v of this.live) {
      v.amp.gain.cancelScheduledValues(t);
      v.amp.gain.setTargetAtTime(0, t, 0.015);
      for (const n of v.nodes) {
        try {
          n.stop(t + 0.09);
        } catch {
          /* finished already */
        }
      }
    }
    this.live = [];
  }

  /** Loudest sample just now, for checking that sound is really coming out. */
  peak(): number {
    if (!this.ctx) return 0;
    const buf = new Float32Array(this.meter.fftSize);
    this.meter.getFloatTimeDomainData(buf);
    return buf.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
  }

  private voice(ctx: AudioContext, p: InstrumentPreset, freq: number, when: number, dur: number, to: AudioNode, strength: number): Voice {
    const nodes: AudioScheduledSourceNode[] = [];
    // The envelope moves one gain and `hush` another, so neither can undo the other.
    const amp = ctx.createGain();
    amp.gain.value = strength;
    amp.connect(to);
    const env = ctx.createGain();
    env.gain.value = 0;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.Q.value = p.q ?? 0.9;
    env.connect(filter).connect(amp);

    const top = ctx.sampleRate / 2.2;
    const cutoff = Math.min(top, Math.max(180, p.cutoff * (freq / 261.63) ** (p.keyTrack ?? 0.5)));
    filter.frequency.setValueAtTime(cutoff, when);
    if (p.filterEnv) {
      filter.frequency.setValueAtTime(Math.min(top, cutoff * 2 ** p.filterEnv), when);
      filter.frequency.exponentialRampToValueAtTime(cutoff, when + (p.filterEnvDecay ?? 0.2));
    }
    const ends = envelope(env.gain, p, when, dur);
    const stop = ends + 0.05;

    const wave = periodicWave(ctx, p.partials);
    const unison = p.unison ?? 1;
    let lfo: GainNode | null = null;
    if (p.vibratoDepth && dur > (p.vibratoDelay ?? 0) + 0.12) {
      const o = ctx.createOscillator();
      lfo = ctx.createGain();
      o.frequency.value = p.vibratoRate ?? 5;
      lfo.gain.setValueAtTime(0, when + (p.vibratoDelay ?? 0.3));
      lfo.gain.linearRampToValueAtTime(p.vibratoDepth, when + (p.vibratoDelay ?? 0.3) + 0.2);
      o.connect(lfo);
      o.start(when);
      o.stop(stop);
      nodes.push(o);
    }
    for (let u = 0; u < unison; u++) {
      const osc = ctx.createOscillator();
      osc.setPeriodicWave(wave);
      osc.frequency.value = freq;
      if (unison > 1) osc.detune.value = (u - (unison - 1) / 2) * (p.detuneCents ?? 8);
      lfo?.connect(osc.detune);
      const g = ctx.createGain();
      g.gain.value = 1 / Math.sqrt(unison);
      osc.connect(g).connect(env);
      osc.start(when);
      osc.stop(stop);
      nodes.push(osc);
    }
    if (p.noise) {
      const src = ctx.createBufferSource();
      src.buffer = noiseBuffer(ctx);
      src.loop = true;
      const band = ctx.createBiquadFilter();
      band.type = 'bandpass';
      band.frequency.value = Math.min(9000, freq * 4);
      const g = ctx.createGain();
      const fade = when + (p.noiseDecay ?? 0.05) + 0.01;
      g.gain.setValueAtTime(0.0001, when);
      g.gain.linearRampToValueAtTime(p.noise, when + 0.004);
      g.gain.exponentialRampToValueAtTime(0.0001, fade);
      src.connect(band).connect(g).connect(amp);
      src.start(when);
      src.stop(fade + 0.05);
      nodes.push(src);
    }
    nodes[nodes.length - 1].onended = () => amp.disconnect();
    return { nodes, amp, ends: stop };
  }
}

/**
 * Shape a note, and say when it is really over.
 *
 * Every point is set later than the one before. Web Audio sorts automation by time whatever order it
 * was given in, so a release that ends before the decay does would turn into a note that swells and clicks.
 */
function envelope(gain: AudioParam, p: InstrumentPreset, when: number, dur: number): number {
  const FLOOR = 0.0002;
  const attack = Math.min(p.attack, Math.max(0.003, dur * 0.4));
  const top = when + attack;
  const settled = top + p.decay;
  gain.setValueAtTime(FLOOR, when);
  gain.linearRampToValueAtTime(p.gain, top);
  // Struck things ring until they are done, however short the written note.
  if (p.sustain <= 0.001) {
    gain.exponentialRampToValueAtTime(FLOOR, settled);
    return settled;
  }
  const hold = Math.max(FLOOR, p.gain * p.sustain);
  const off = Math.max(when + dur, top + 0.02);
  if (off >= settled) {
    gain.exponentialRampToValueAtTime(hold, settled);
    gain.setValueAtTime(hold, off);
  } else gain.exponentialRampToValueAtTime(Math.max(FLOOR, p.gain * (hold / p.gain) ** ((off - top) / p.decay)), off);
  gain.exponentialRampToValueAtTime(FLOOR, off + p.release);
  return off + p.release;
}

/** A small warm room: noise dying away, duller as it goes. */
function roomSound(ctx: AudioContext): AudioBuffer {
  const n = Math.floor(ctx.sampleRate * 1.3);
  const buf = ctx.createBuffer(2, n, ctx.sampleRate);
  for (let c = 0; c < 2; c++) {
    const d = buf.getChannelData(c);
    let low = 0;
    for (let i = 0; i < n; i++) {
      const t = i / n;
      low += (Math.random() * 2 - 1 - low) * (0.5 - 0.42 * t);
      d[i] = i < ctx.sampleRate * 0.008 ? 0 : low * (1 - t) ** 3.2;
    }
  }
  return buf;
}

export const engine = new Engine();
