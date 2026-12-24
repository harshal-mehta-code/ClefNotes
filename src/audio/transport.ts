/**
 * Playing a timeline: where we are, how fast, round what loop. A timer looks a moment ahead and hands
 * the engine whatever falls due, so timing comes from the audio clock and not from the browser's mood.
 */
import type { InstrumentId } from './instruments';
import { engine } from './engine';
import type { Timeline } from '../score/timeline';

const AHEAD = 0.16;
const EVERY = 30;

export interface Playing {
  /** Quarter-notes from the start of the timeline. */
  t: number;
  playing: boolean;
  /** Beats left before the music starts. */
  counting: number;
}

class Transport {
  line: Timeline = { sounds: [], glows: [], steps: [], clicks: [], total: 0 };
  loop = false;
  metronome = false;
  countIn = false;
  /** How a part is to sound; channels are named after parts. */
  voiceOf: (part: string) => InstrumentId = () => 'piano';

  private bpm = 96;
  private on = false;
  private pos = 0;
  /** Where the clock stood, in time and in music, when it was last set. */
  private base = { time: 0, beat: 0 };
  /** Next sound and click to hand over, counted on through every pass of the loop. */
  private next = { sound: 0, click: 0, pass: 0, clickPass: 0 };
  private lead = 0;
  private timer: ReturnType<typeof setInterval> | null = null;
  private watchers = new Set<() => void>();
  private lock: { release: () => Promise<void> } | null = null;

  /** Told whenever playing starts, stops, or is moved. */
  watch(f: () => void): () => void {
    this.watchers.add(f);
    return () => this.watchers.delete(f);
  }
  private tell() {
    this.watchers.forEach((f) => f());
  }

  get playing(): boolean {
    return this.on;
  }
  get tempo(): number {
    return this.bpm;
  }

  /** Absolute music time, which keeps counting through repeats of a loop. */
  private clock(): number {
    return this.base.beat + ((engine.now - this.base.time) * this.bpm) / 60;
  }

  state(): Playing {
    if (!this.on) return { t: this.pos, playing: false, counting: 0 };
    const c = this.clock() - (engine.latency * this.bpm) / 60;
    if (c < this.lead) return { t: this.lead, playing: true, counting: this.lead - c };
    const { total } = this.line;
    return { t: this.loop && total ? c % total : Math.min(c, total), playing: true, counting: 0 };
  }

  /** Change what is being played, keeping the place if there is one to keep. */
  load(line: Timeline, at: number | null) {
    const was = this.on;
    const t = at ?? 0;
    if (was) this.halt();
    this.line = line;
    this.pos = Math.max(0, Math.min(t, Math.max(0, line.total - 1e-3)));
    if (was && at !== null) void this.play(false);
    else this.tell();
  }

  setTempo(bpm: number) {
    if (this.on) {
      this.base = { time: engine.now, beat: this.clock() };
    }
    this.bpm = bpm;
  }

  async play(count = this.countIn) {
    if (this.on || !this.line.total) return;
    await engine.ensure();
    if (this.on) return;
    if (this.pos >= this.line.total - 0.01) this.pos = 0;
    this.on = true;
    this.lead = this.pos;
    const start = engine.now + 0.08;
    let wait = 0;
    if (count) {
      // One bar of clicks at the beat the music is about to have.
      const near = this.line.clicks.filter((c) => c.t >= this.pos - 4.01).slice(0, 9);
      const beat = near.length > 2 ? Math.max(0.5, near[2].t - near[1].t) : 1;
      const step = this.line.steps.find((s) => this.pos < s.t + s.len);
      const n = Math.max(2, Math.min(6, Math.round((step?.len ?? 4) / beat)));
      wait = n * beat;
      for (let i = 0; i < n; i++) engine.click(start + (i * beat * 60) / this.bpm, i === 0);
    }
    this.base = { time: start, beat: this.pos - wait };
    const { sounds, clicks } = this.line;
    const first = (l: Array<{ t: number }>) => {
      const i = l.findIndex((s) => s.t >= this.pos - 1e-4);
      return i < 0 ? l.length : i;
    };
    this.next = { sound: first(sounds), click: first(clicks), pass: 0, clickPass: 0 };
    // Notes already sounding at this moment join in for what is left of them.
    for (const s of sounds) {
      if (s.t >= this.pos - 1e-4) break;
      const left = s.t + s.dur - this.pos;
      if (left > 0.2) this.sound(s.midi, start + (wait * 60) / this.bpm, (left * 60) / this.bpm, s.parts);
    }
    this.timer = setInterval(this.tick, EVERY);
    this.tick();
    void this.keepAwake(true);
    this.tell();
  }

  pause() {
    if (!this.on) return;
    this.pos = this.state().t;
    this.halt();
    this.tell();
  }

  toggle() {
    if (this.on) this.pause();
    else void this.play();
  }

  /** Move to a moment in the timeline, carrying on from there if playing. */
  seek(t: number) {
    const was = this.on;
    if (was) this.halt();
    this.pos = Math.max(0, Math.min(t, this.line.total));
    if (was) void this.play(false);
    else this.tell();
  }

  private halt() {
    this.on = false;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    engine.hush();
    void this.keepAwake(false);
  }

  private sound(midi: number, when: number, secs: number, parts: string[]) {
    // Two people on one note are heard as the louder of the two, not as both at once.
    const who = parts.reduce((a, b) => (engine.level(b) > engine.level(a) ? b : a), parts[0] ?? 'all');
    engine.note(midi, when, Math.max(0.06, secs * 0.96), this.voiceOf(who), who);
  }

  private tick = () => {
    if (!this.on) return;
    const { sounds, clicks, total } = this.line;
    const secs = 60 / this.bpm;
    // A page in the background is only woken once a second.
    const ahead = document.hidden ? 1.6 : AHEAD;
    const until = this.clock() + ahead / secs;
    const at = (beat: number) => this.base.time + (beat - this.base.beat) * secs;
    const n = this.next;
    for (let guard = 0; guard < 4000; guard++) {
      if (n.sound >= sounds.length) {
        if (!this.loop || !sounds.length) break;
        if ((n.pass + 1) * total > until) break;
        n.sound = 0;
        n.pass++;
      }
      const s = sounds[n.sound];
      const t = n.pass * total + s.t;
      if (t > until) break;
      this.sound(s.midi, at(t), Math.min(s.dur, this.loop ? total - s.t : Infinity) * secs, s.parts);
      n.sound++;
    }
    for (let guard = 0; guard < 4000; guard++) {
      if (n.click >= clicks.length) {
        if (!this.loop || !clicks.length) break;
        if ((n.clickPass + 1) * total > until) break;
        n.click = 0;
        n.clickPass++;
      }
      const c = clicks[n.click];
      const t = n.clickPass * total + c.t;
      if (t > until) break;
      if (this.metronome && at(t) > engine.now - 0.02) engine.click(Math.max(at(t), engine.now), c.strong);
      n.click++;
    }
    if (!this.loop && this.clock() > total + 0.4 / secs) {
      this.on = false;
      if (this.timer) clearInterval(this.timer);
      this.timer = null;
      this.pos = 0;
      void this.keepAwake(false);
      this.tell();
    }
  };

  private async keepAwake(on: boolean) {
    try {
      if (on && !this.lock) {
        const nav = navigator as Navigator & { wakeLock?: { request(kind: 'screen'): Promise<{ release: () => Promise<void> }> } };
        this.lock = (await nav.wakeLock?.request('screen')) ?? null;
        if (!this.on) await this.keepAwake(false);
      } else if (!on && this.lock) {
        const l = this.lock;
        this.lock = null;
        await l.release();
      }
    } catch {
      /* a battery saver may refuse, and that is its right */
    }
  }
}

export const transport = new Transport();
