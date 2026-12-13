/**
 * Procedural soundscape (Web Audio, no samples): wind, war drums, the glassy "seal",
 * the wax-crack of a dispatch, and the great horn when a keep falls.
 * Starts on the player's first click (browsers require a gesture) unless they muted it
 * before; the choice is remembered.
 */
type Cue = "seal" | "drums" | "crack" | "horn" | "held" | "tick";

class Soundscape {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private windGain: GainNode | null = null;
  private noise: AudioBuffer | null = null;
  enabled = false;
  private listeners = new Set<(on: boolean) => void>();
  private musicTimer: number | null = null;
  private static PREF = "fogkeep:sound";

  onChange(f: (on: boolean) => void) {
    this.listeners.add(f);
    return () => this.listeners.delete(f);
  }

  /** Called on the first user gesture: browsers only allow audio after one. */
  autoStart() {
    if (this.enabled) return;
    let pref: string | null = null;
    try {
      pref = localStorage.getItem(Soundscape.PREF);
    } catch {
      /* private mode */
    }
    if (pref !== "off") void this.setEnabled(true, false);
  }

  async setEnabled(on: boolean, remember = true) {
    this.enabled = on;
    if (remember) {
      try {
        localStorage.setItem(Soundscape.PREF, on ? "on" : "off");
      } catch {
        /* private mode */
      }
    }
    if (on) {
      this.ensure();
      await this.ctx!.resume();
      this.fade(this.master!.gain, 0.8, 0.6);
      this.startMusic();
    } else if (this.master) {
      this.fade(this.master.gain, 0, 0.4);
      this.stopMusic();
    }
    this.listeners.forEach((f) => f(on));
  }

  /**
   * War-camp music bed: a low D drone and slow plucked notes from D dorian, quiet enough
   * to sit under drums, horns and a speaking voice.
   */
  private musicGain: GainNode | null = null;
  private startMusic() {
    if (!this.ctx || !this.master || this.musicTimer !== null) return;
    const ctx = this.ctx;
    if (!this.musicGain) {
      this.musicGain = ctx.createGain();
      this.musicGain.gain.value = 0.11;
      this.musicGain.connect(this.master);
      for (const [f, g] of [
        [73.42, 0.35],
        [110, 0.18],
        [146.83, 0.06],
      ] as const) {
        const o = ctx.createOscillator();
        o.type = "sine";
        o.frequency.value = f;
        const og = ctx.createGain();
        og.gain.value = g;
        const lfo = ctx.createOscillator();
        lfo.frequency.value = 0.05 + f / 4000;
        const lg = ctx.createGain();
        lg.gain.value = g * 0.4;
        lfo.connect(lg).connect(og.gain);
        o.connect(og).connect(this.musicGain);
        o.start();
        lfo.start();
      }
    }
    const scale = [293.66, 329.63, 349.23, 392, 440, 493.88, 523.25, 587.33];
    let step = 0;
    const pluck = () => {
      if (!this.ctx || !this.musicGain) return;
      const t = this.ctx.currentTime + 0.02;
      const f = scale[Math.floor(Math.random() * scale.length)] / (Math.random() < 0.5 ? 2 : 1);
      const o = this.ctx.createOscillator();
      o.type = "triangle";
      o.frequency.value = f;
      const lp = this.ctx.createBiquadFilter();
      lp.type = "lowpass";
      lp.frequency.value = 1400;
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.32, t + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 2.4);
      o.connect(lp).connect(g).connect(this.musicGain);
      o.start(t);
      o.stop(t + 2.5);
      // A soft frame-drum heartbeat every fourth note.
      if (step++ % 4 === 0) {
        const d = this.ctx.createOscillator();
        d.frequency.setValueAtTime(90, t);
        d.frequency.exponentialRampToValueAtTime(45, t + 0.3);
        const dg = this.ctx.createGain();
        dg.gain.setValueAtTime(0.0001, t);
        dg.gain.exponentialRampToValueAtTime(0.5, t + 0.005);
        dg.gain.exponentialRampToValueAtTime(0.0001, t + 0.4);
        d.connect(dg).connect(this.musicGain);
        d.start(t);
        d.stop(t + 0.45);
      }
    };
    pluck();
    this.musicTimer = window.setInterval(pluck, 1700);
  }

  private stopMusic() {
    if (this.musicTimer !== null) window.clearInterval(this.musicTimer);
    this.musicTimer = null;
  }

  private ensure() {
    if (this.ctx) return;
    const ctx = new AudioContext();
    this.ctx = ctx;
    this.master = ctx.createGain();
    this.master.gain.value = 0;
    // Gentle bus compression keeps drums and horn under a speaking voice.
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -24;
    comp.ratio.value = 4;
    this.master.connect(comp).connect(ctx.destination);

    const len = ctx.sampleRate * 2;
    this.noise = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    this.startWind();
  }

  private fade(p: AudioParam, to: number, secs: number) {
    const t = this.ctx!.currentTime;
    p.cancelScheduledValues(t);
    p.setValueAtTime(p.value, t);
    p.linearRampToValueAtTime(to, t + secs);
  }

  private noiseSource(loop = false) {
    const s = this.ctx!.createBufferSource();
    s.buffer = this.noise;
    s.loop = loop;
    return s;
  }

  /** Low wind through the battlements: band-passed noise with a slow sweeping filter. */
  private startWind() {
    const ctx = this.ctx!;
    const src = this.noiseSource(true);
    const bp = ctx.createBiquadFilter();
    bp.type = "bandpass";
    bp.frequency.value = 420;
    bp.Q.value = 0.7;
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 0.07;
    const lfoGain = ctx.createGain();
    lfoGain.gain.value = 240;
    lfo.connect(lfoGain).connect(bp.frequency);
    this.windGain = ctx.createGain();
    this.windGain.gain.value = 0.09;
    src.connect(bp).connect(this.windGain).connect(this.master!);
    src.start();
    lfo.start();
  }

  play(cue: Cue) {
    if (!this.enabled || !this.ctx || !this.master) return;
    const ctx = this.ctx;
    const t = ctx.currentTime + 0.01;
    const out = this.master;

    const env = (g: GainNode, peak: number, a: number, r: number, at = t) => {
      g.gain.setValueAtTime(0.0001, at);
      g.gain.exponentialRampToValueAtTime(peak, at + a);
      g.gain.exponentialRampToValueAtTime(0.0001, at + a + r);
    };

    if (cue === "drums") {
      // Eight slow war-drum hits with a falling pitch body and a noise skin.
      for (let i = 0; i < 8; i++) {
        const at = t + i * 0.55 + (i % 2 ? 0.12 : 0);
        const o = ctx.createOscillator();
        o.frequency.setValueAtTime(110, at);
        o.frequency.exponentialRampToValueAtTime(42, at + 0.35);
        const g = ctx.createGain();
        env(g, i % 4 === 0 ? 0.9 : 0.55, 0.005, 0.5, at);
        o.connect(g).connect(out);
        o.start(at);
        o.stop(at + 0.6);
        const n = this.noiseSource();
        const lp = ctx.createBiquadFilter();
        lp.type = "lowpass";
        lp.frequency.value = 900;
        const ng = ctx.createGain();
        env(ng, 0.12, 0.002, 0.08, at);
        n.connect(lp).connect(ng).connect(out);
        n.start(at);
        n.stop(at + 0.12);
      }
    } else if (cue === "seal") {
      // Two detuned glassy partials with a soft echo: a value disappears into ciphertext.
      const fb = ctx.createDelay();
      fb.delayTime.value = 0.23;
      const fbg = ctx.createGain();
      fbg.gain.value = 0.35;
      fb.connect(fbg).connect(fb);
      fb.connect(out);
      for (const [f, p] of [
        [880, 0.18],
        [1318.5, 0.1],
        [1764, 0.05],
      ] as const) {
        const o = ctx.createOscillator();
        o.type = "sine";
        o.frequency.setValueAtTime(f, t);
        o.frequency.exponentialRampToValueAtTime(f * 0.985, t + 1.4);
        const g = ctx.createGain();
        env(g, p, 0.02, 1.4);
        o.connect(g);
        g.connect(out);
        g.connect(fb);
        o.start(t);
        o.stop(t + 1.6);
      }
    } else if (cue === "crack") {
      // Wax seal: a dry high crack and a short low thump.
      const n = this.noiseSource();
      const hp = ctx.createBiquadFilter();
      hp.type = "highpass";
      hp.frequency.value = 2200;
      const g = ctx.createGain();
      env(g, 0.5, 0.001, 0.07);
      n.connect(hp).connect(g).connect(out);
      n.start(t);
      n.stop(t + 0.1);
      const o = ctx.createOscillator();
      o.frequency.value = 160;
      const og = ctx.createGain();
      env(og, 0.25, 0.002, 0.12);
      o.connect(og).connect(out);
      o.start(t);
      o.stop(t + 0.15);
    } else if (cue === "horn") {
      // A great horn: stacked sawtooth partials through a lowpass that opens and closes.
      const lp = ctx.createBiquadFilter();
      lp.type = "lowpass";
      lp.frequency.setValueAtTime(300, t);
      lp.frequency.linearRampToValueAtTime(1400, t + 0.8);
      lp.frequency.linearRampToValueAtTime(500, t + 2.8);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.35, t + 0.4);
      g.gain.setValueAtTime(0.35, t + 2.2);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 3.2);
      lp.connect(g).connect(out);
      for (const [f, det] of [
        [98, -6],
        [98, 7],
        [147, 0],
      ] as const) {
        const o = ctx.createOscillator();
        o.type = "sawtooth";
        o.frequency.setValueAtTime(f * 0.94, t);
        o.frequency.linearRampToValueAtTime(f, t + 0.35);
        o.detune.value = det;
        o.connect(lp);
        o.start(t);
        o.stop(t + 3.3);
      }
    } else if (cue === "held") {
      // The walls hold: a low, closed stone thud and a minor drone.
      const o = ctx.createOscillator();
      o.type = "triangle";
      o.frequency.setValueAtTime(73.4, t);
      const g = ctx.createGain();
      env(g, 0.4, 0.02, 1.8);
      o.connect(g).connect(out);
      o.start(t);
      o.stop(t + 2);
      const o2 = ctx.createOscillator();
      o2.type = "sine";
      o2.frequency.value = 87.3;
      const g2 = ctx.createGain();
      env(g2, 0.2, 0.3, 1.6);
      o2.connect(g2).connect(out);
      o2.start(t);
      o2.stop(t + 2);
    } else if (cue === "tick") {
      const o = ctx.createOscillator();
      o.type = "square";
      o.frequency.value = 1900;
      const lp = ctx.createBiquadFilter();
      lp.type = "lowpass";
      lp.frequency.value = 2600;
      const g = ctx.createGain();
      env(g, 0.04, 0.001, 0.03);
      o.connect(lp).connect(g).connect(out);
      o.start(t);
      o.stop(t + 0.05);
    }
  }
}

export const sound = new Soundscape();
