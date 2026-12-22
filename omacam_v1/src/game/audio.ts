/**
 * Synthesized sound set (WebAudio) - no assets needed.
 * Wood / ceramic hits use modal synthesis (a handful of damped partials) plus a
 * filtered noise transient, everything goes through a tiny room reverb.
 */
export type HitSurface = "tray" | "table" | "bowl" | "soft";

interface NoiseOpts {
  type?: BiquadFilterType;
  f0: number;
  f1?: number;
  q?: number;
  dur: number;
  gain: number;
  attack?: number;
  delay?: number;
}

export class Sfx {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private conv: ConvolverNode | null = null;
  private noise: AudioBuffer | null = null;
  muted = false;
  private dest: AudioNode | null = null;

  unlock() {
    if (!this.ctx) {
      const AC =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AC) return;
      const ctx = new AC();
      this.ctx = ctx;
      const master = ctx.createGain();
      master.gain.value = this.muted ? 0 : 0.9;
      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -14;
      comp.ratio.value = 4;
      master.connect(comp);
      comp.connect(ctx.destination);
      this.master = master;

      // short synthetic room impulse
      const conv = ctx.createConvolver();
      const len = Math.floor(ctx.sampleRate * 0.45);
      const ir = ctx.createBuffer(2, len, ctx.sampleRate);
      for (let c = 0; c < 2; c++) {
        const d = ir.getChannelData(c);
        for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3.2);
      }
      conv.buffer = ir;
      const wet = ctx.createGain();
      wet.gain.value = 0.16;
      conv.connect(wet);
      wet.connect(master);
      this.conv = conv;

      const nl = Math.floor(ctx.sampleRate * 0.6);
      this.noise = ctx.createBuffer(1, nl, ctx.sampleRate);
      const nd = this.noise.getChannelData(0);
      for (let i = 0; i < nl; i++) nd[i] = Math.random() * 2 - 1;
    }
    if (this.ctx.state === "suspended") void this.ctx.resume();
    this.startMusic();
  }

  setMuted(m: boolean) {
    this.muted = m;
    if (this.master && this.ctx) {
      this.master.gain.setTargetAtTime(m ? 0 : 0.9, this.ctx.currentTime, 0.02);
    }
  }

  // ------------------------------------------------------------ primitives
  private route(node: AudioNode, reverb = 0.5) {
    if (!this.master || !this.ctx) return;
    node.connect(this.dest ?? this.master);
    const conv = this.conv;
    if (conv && reverb > 0) {
      const send = this.ctx.createGain();
      send.gain.value = reverb;
      node.connect(send);
      send.connect(conv);
    }
  }

  /** sum of exponentially decaying sine partials */
  private modal(
    freqs: number[],
    decays: number[],
    gains: number[],
    vol: number,
    delay = 0,
    lowpass = 0,
    reverb = 0.5
  ) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime + delay;
    const bus = this.ctx.createGain();
    bus.gain.value = 1;
    let out: AudioNode = bus;
    if (lowpass > 0) {
      const lp = this.ctx.createBiquadFilter();
      lp.type = "lowpass";
      lp.frequency.value = lowpass;
      bus.connect(lp);
      out = lp;
    }
    freqs.forEach((f, i) => {
      const o = this.ctx!.createOscillator();
      const g = this.ctx!.createGain();
      o.type = "sine";
      o.frequency.setValueAtTime(f, t);
      o.frequency.exponentialRampToValueAtTime(f * 0.985, t + decays[i] * 2);
      const peak = gains[i] * vol;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(peak, t + 0.0012);
      g.gain.exponentialRampToValueAtTime(0.0001, t + decays[i] * 2.4);
      o.connect(g);
      g.connect(bus);
      o.start(t);
      o.stop(t + decays[i] * 2.4 + 0.03);
    });
    this.route(out, reverb);
  }

  private noiseBurst(o: NoiseOpts, reverb = 0.3) {
    if (!this.ctx || !this.noise) return;
    const t = this.ctx.currentTime + (o.delay ?? 0);
    const src = this.ctx.createBufferSource();
    src.buffer = this.noise;
    src.loop = true;
    const f = this.ctx.createBiquadFilter();
    f.type = o.type ?? "bandpass";
    f.frequency.setValueAtTime(o.f0, t);
    if (o.f1) f.frequency.exponentialRampToValueAtTime(o.f1, t + o.dur);
    f.Q.value = o.q ?? 1;
    const g = this.ctx.createGain();
    const a = o.attack ?? 0.002;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(o.gain, t + a);
    g.gain.exponentialRampToValueAtTime(0.0001, t + o.dur);
    src.connect(f);
    f.connect(g);
    this.route(g, reverb);
    src.start(t, Math.random() * 0.3);
    src.stop(t + o.dur + 0.03);
  }

  private tone(
    freq: number,
    dur: number,
    gain: number,
    type: OscillatorType = "sine",
    delay = 0,
    endFreq?: number,
    reverb = 0.35
  ) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime + delay;
    const o = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    if (endFreq) o.frequency.exponentialRampToValueAtTime(endFreq, t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(gain, t + 0.005);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g);
    this.route(g, reverb);
    o.start(t);
    o.stop(t + dur + 0.05);
  }

  // ------------------------------------------------------------ chopsticks
  /** A chopstick part (tip / body) hitting a surface. */
  clack(intensity: number, part: "tip" | "body", surface: HitSurface = "table") {
    if (!this.ctx) return;
    const v = Math.max(0.14, Math.min(1, intensity));
    const j = 0.94 + Math.random() * 0.12;
    const p = part === "tip" ? 1.22 : 0.82;
    const dm = part === "tip" ? 0.7 : 1.0;
    switch (surface) {
      case "table":
        this.modal(
          [1150 * p * j, 2950 * p * j, 5300 * p * j, 7900 * p * j],
          [0.035 * dm, 0.022 * dm, 0.014 * dm, 0.009],
          [0.5, 0.3, 0.16, 0.08],
          v,
          0,
          9000
        );
        this.modal([170 * j, 330 * j], [0.05, 0.035], [0.5, 0.25], v * (part === "body" ? 1.1 : 0.7), 0, 0, 0.2);
        this.noiseBurst({ f0: 2600, q: 0.9, dur: 0.018, gain: 0.55 * v }, 0.15);
        break;
      case "tray":
        this.modal(
          [820 * p * j, 1980 * p * j, 3600 * p * j],
          [0.06 * dm, 0.035 * dm, 0.02 * dm],
          [0.5, 0.3, 0.14],
          v,
          0,
          8000
        );
        this.modal([310 * j, 520 * j], [0.09, 0.06], [0.45, 0.25], v, 0, 0, 0.4);
        this.noiseBurst({ f0: 2000, q: 0.8, dur: 0.02, gain: 0.5 * v }, 0.2);
        break;
      case "bowl":
        this.modal(
          [2350 * j, 5450 * j, 8300 * j],
          [0.16, 0.09, 0.05],
          [0.38, 0.22, 0.1],
          v,
          0,
          0,
          0.6
        );
        this.noiseBurst({ f0: 3800, q: 1, dur: 0.012, gain: 0.4 * v }, 0.2);
        break;
      default:
        // landing in soft food (noodles): muffled tap
        this.noiseBurst({ type: "lowpass", f0: 900, dur: 0.05, gain: 0.35 * v }, 0.1);
        this.modal([240 * j], [0.03], [0.4], v, 0, 0, 0.1);
    }
  }

  /** a stick picked up off the surface */
  lift() {
    if (!this.ctx) return;
    this.noiseBurst({ f0: 1700, f1: 2600, q: 1.4, dur: 0.07, gain: 0.1, attack: 0.02 }, 0.2);
    this.modal([2200, 4300], [0.012, 0.008], [0.2, 0.1], 0.5, 0.05);
  }

  /** the two tips touching with nothing between them */
  tipsTap() {
    this.modal([1900, 3700, 5400], [0.028, 0.018, 0.012], [0.42, 0.2, 0.1], 0.5, 0, 9000, 0.35);
    this.noiseBurst({ f0: 3200, q: 1.5, dur: 0.012, gain: 0.25 }, 0.15);
  }

  /** a drop of sauce falling from a sushi: a tiny plip into a bowl, a quieter tick on the tray */
  drip(inBowl: boolean) {
    if (!this.ctx) return;
    const f = (inBowl ? 760 : 1250) * (0.9 + Math.random() * 0.25);
    this.tone(f, 0.05, inBowl ? 0.16 : 0.07, "sine", 0, f * 0.55, 0.25);
  }

  /** a sushi wiped along the rim of a bowl: a short soft scrape */
  wipe() {
    if (!this.ctx) return;
    this.noiseBurst({ type: "bandpass", f0: 1500, f1: 900, q: 0.9, dur: 0.1, gain: 0.16 }, 0.1);
  }

  /** a key of the stopwatch: a short mechanical clack when it goes in, a lighter one when it pops out */
  key(down: boolean) {
    if (!this.ctx) return;
    if (down) {
      this.modal([2300, 4100, 6200], [0.012, 0.01, 0.008], [0.55, 0.3, 0.14], 0.7, 0, 9000, 0.12);
      this.modal([380, 720], [0.035, 0.022], [0.5, 0.25], 0.55, 0.012, 0, 0.1);
      this.noiseBurst({ f0: 2600, q: 1.2, dur: 0.01, gain: 0.35 }, 0.1);
    } else {
      this.modal([3000, 5200], [0.008, 0.006], [0.4, 0.2], 0.4, 0, 9000, 0.1);
      this.modal([520], [0.02], [0.3], 0.3, 0.006, 0, 0.08);
    }
  }

  /** a soft tick for the buttons of the menus */
  ui() {
    if (!this.ctx) return;
    this.modal([2700, 4800], [0.01, 0.007], [0.4, 0.18], 0.34, 0, 9000, 0.1);
    this.modal([460], [0.02], [0.25], 0.26, 0.005, 0, 0.08);
  }

  /** one snap of the decorative chopstick clap: two dry wooden taps, a little higher each time */
  clap(step: number) {
    if (!this.ctx) return;
    const up = 1 + step * 0.045;
    this.modal([1750 * up, 3350 * up, 5200 * up, 7600], [0.03, 0.02, 0.012, 0.008], [0.5, 0.34, 0.18, 0.08], 0.9, 0, 9000, 0.3);
    this.modal([620 * up, 1100 * up], [0.02, 0.014], [0.3, 0.14], 0.6, 0, 0, 0.2);
    this.noiseBurst({ f0: 3400, q: 1.1, dur: 0.014, gain: 0.45 }, 0.15);
  }

  // ------------------------------------------------------------ catching
  grip(kind: "sushi" | "noodle") {
    if (!this.ctx) return;
    // two little wooden contacts
    this.modal([2500, 4700], [0.012, 0.008], [0.3, 0.15], 0.6, 0, 0, 0.2);
    this.modal([2800, 5200], [0.012, 0.008], [0.26, 0.13], 0.55, 0.014, 0, 0.2);
    if (kind === "sushi") {
      // soft pressed rice
      this.noiseBurst({ type: "lowpass", f0: 900, f1: 380, q: 0.7, dur: 0.1, gain: 0.2, attack: 0.012, delay: 0.015 }, 0.1);
      this.noiseBurst({ type: "bandpass", f0: 3500, q: 2, dur: 0.02, gain: 0.07, delay: 0.05 }, 0.1);
    } else {
      // wet squelch
      this.noiseBurst({ f0: 380, f1: 1500, q: 5, dur: 0.17, gain: 0.24, attack: 0.01, delay: 0.012 }, 0.2);
      this.noiseBurst({ f0: 1100, f1: 520, q: 4, dur: 0.1, gain: 0.14, delay: 0.1 }, 0.2);
    }
  }

  // ------------------------------------------------------------ dropping
  /** an item hitting a surface after being dropped */
  land(kind: "sushi" | "noodle", surface: "tray" | "table" | "soft", intensity: number) {
    if (!this.ctx) return;
    const v = Math.max(0.2, Math.min(1, intensity / 9));
    if (kind === "sushi") {
      this.tone(surface === "table" ? 170 : 130, 0.09, 0.4 * v, "sine", 0, 80, 0.2);
      this.noiseBurst({ type: "lowpass", f0: 700, dur: 0.07, gain: 0.28 * v }, 0.15);
      this.noiseBurst({ f0: 3000, q: 1.2, dur: 0.02, gain: 0.12 * v }, 0.15);
      // a few grains of rice
      for (let i = 0; i < 3; i++) {
        this.noiseBurst(
          { f0: 4200 + Math.random() * 1500, q: 3, dur: 0.012, gain: 0.05 * v, delay: 0.03 + Math.random() * 0.09 },
          0.1
        );
      }
    } else if (surface === "soft") {
      this.noiseBurst({ type: "lowpass", f0: 800, dur: 0.1, gain: 0.3 * v }, 0.15);
      this.noiseBurst({ f0: 500, f1: 900, q: 3, dur: 0.1, gain: 0.12 * v }, 0.15);
    } else {
      // wet slap of noodles on lacquer / wood
      this.noiseBurst({ f0: 650, f1: 380, q: 0.9, dur: 0.16, gain: 0.45 * v, attack: 0.004 }, 0.25);
      this.noiseBurst({ f0: 2300, q: 1.5, dur: 0.03, gain: 0.25 * v }, 0.2);
      this.tone(120, 0.12, 0.35 * v, "sine", 0, 70, 0.2);
      this.noiseBurst({ f0: 1200, f1: 700, q: 4, dur: 0.08, gain: 0.12 * v, delay: 0.08 }, 0.2);
    }
  }

  /** an item clipping a bowl rim */
  clink(intensity = 0.7) {
    this.clack(intensity, "tip", "bowl");
  }

  /** a sushi going into a dip bowl */
  dip(id: string) {
    if (!this.ctx) return;
    if (id === "soy") {
      this.tone(280, 0.1, 0.3, "sine", 0, 900, 0.4); // bubble up-chirp
      this.noiseBurst({ type: "lowpass", f0: 1300, f1: 500, dur: 0.16, gain: 0.2 }, 0.3);
      this.tone(150, 0.12, 0.22, "sine", 0.01, 90, 0.2);
    } else if (id === "wasabi") {
      // thick paste
      this.noiseBurst({ type: "lowpass", f0: 600, f1: 300, q: 1, dur: 0.18, gain: 0.3, attack: 0.02 }, 0.2);
      this.tone(210, 0.1, 0.18, "sine", 0.02, 120, 0.2);
      this.noiseBurst({ f0: 1400, q: 5, dur: 0.05, gain: 0.08, delay: 0.1 }, 0.2);
    } else {
      this.tone(420, 0.08, 0.24, "sine", 0, 1150, 0.4);
      this.noiseBurst({ f0: 900, f1: 450, q: 3, dur: 0.12, gain: 0.18 }, 0.25);
      this.tone(190, 0.1, 0.18, "sine", 0.02, 110, 0.2);
    }
  }

  /** a soft, round tone: slow attack, long smooth decay (no click) */
  private soft(freq: number, dur: number, gain: number, attack = 0.03, delay = 0, reverb = 0.5) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime + delay;
    const o = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    const lp = this.ctx.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.value = Math.max(900, freq * 2.2);
    o.type = "sine";
    o.frequency.value = freq;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(gain, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(lp);
    lp.connect(g);
    this.route(g, reverb);
    o.start(t);
    o.stop(t + dur + 0.05);
  }

  /** a gentle, low reward when a bowl bonus is registered */
  bonus(id: string) {
    const base = id === "soy" ? 330 : id === "wasabi" ? 370 : 415;
    this.soft(base, 0.5, 0.045, 0.04, 0.04);
    this.soft(base * 1.5, 0.62, 0.028, 0.05, 0.11);
  }

  /** noodles slipping out of the grip */
  slip() {
    if (!this.ctx) return;
    this.noiseBurst({ f0: 1900, f1: 450, q: 3, dur: 0.26, gain: 0.24, attack: 0.02 }, 0.25);
    this.noiseBurst({ f0: 700, f1: 380, q: 4, dur: 0.1, gain: 0.14, delay: 0.2 }, 0.25);
    this.modal([2600, 4900], [0.01, 0.007], [0.2, 0.1], 0.5, 0, 0, 0.2);
  }

  // ------------------------------------------------------------ transferring
  /** noodles dropped into the target bowl */
  transfer(clean: boolean) {
    if (!this.ctx) return;
    this.noiseBurst({ f0: 900, f1: 380, q: 2, dur: 0.18, gain: 0.34, attack: 0.008 }, 0.35);
    this.tone(420, 0.13, 0.26, "sine", 0, 160, 0.3);
    this.noiseBurst({ type: "lowpass", f0: 700, dur: 0.12, gain: 0.2, delay: 0.1 }, 0.3);
    this.modal([2350, 5450], [0.1, 0.06], [0.25, 0.12], 0.5, 0.02, 0, 0.6); // soft ceramic tick
    if (clean) {
      this.tone(659, 0.34, 0.1, "sine", 0.16, undefined, 0.5);
      this.tone(988, 0.5, 0.1, "sine", 0.26, undefined, 0.5);
    } else {
      this.tone(155, 0.32, 0.22, "triangle", 0.12, 110, 0.3);
      this.tone(164, 0.34, 0.14, "sawtooth", 0.12, 118, 0.3);
    }
  }

  /** a soft, low, smooth "ding": two round tones, no sharp attack */
  ding() {
    if (!this.ctx) return;
    this.soft(392, 0.7, 0.06, 0.035, 0, 0.6);
    this.soft(588, 0.85, 0.032, 0.05, 0.05, 0.6);
    this.soft(196, 0.6, 0.03, 0.04, 0, 0.4);
  }

  /** a sushi carried across the delivery line: just a bell "ding" */
  deliver() {
    this.ding();
  }

  /** a sushi carried across the eating line: three soft chews, then a small bell */
  eat() {
    if (!this.ctx) return;
    for (let i = 0; i < 3; i++) {
      const d = i * 0.15;
      this.noiseBurst({ type: "lowpass", f0: 820 - i * 90, f1: 260, q: 0.8, dur: 0.1, gain: 0.3, attack: 0.012, delay: d }, 0.1);
      this.noiseBurst({ type: "bandpass", f0: 2300 + i * 200, q: 1.6, dur: 0.022, gain: 0.07, delay: d + 0.015 }, 0.1);
      this.tone(160 - i * 10, 0.09, 0.09, "sine", d, 90, 0.1);
    }
    this.soft(523, 0.55, 0.045, 0.03, 0.5, 0.6);
    this.soft(784, 0.65, 0.025, 0.04, 0.55, 0.6);
  }

  /** noodles that became dirty on the tray */
  dirty() {
    this.tone(180, 0.2, 0.12, "triangle", 0.1, 130, 0.2);
  }

  /** a wooden bowl jostled on the lacquered tray: a few quick hollow knocks */
  bowlKnock(intensity = 0.8) {
    if (!this.ctx) return;
    const j = 0.95 + Math.random() * 0.1;
    const hits: [number, number][] = [
      [0, 1],
      [0.07, 0.62],
      [0.13, 0.4],
      [0.18, 0.22],
    ];
    for (const [d, g] of hits) {
      const v = intensity * g;
      this.modal(
        [230 * j, 470 * j, 840 * j, 1650 * j],
        [0.07, 0.045, 0.028, 0.015],
        [0.5, 0.3, 0.16, 0.07],
        v,
        d,
        3200,
        0.45
      );
      this.noiseBurst({ f0: 1500, q: 0.9, dur: 0.016, gain: 0.28 * v, delay: d }, 0.2);
    }
  }

  /** chopsticks twirling through noodles */
  swirl() {
    if (!this.ctx) return;
    const j = 0.9 + Math.random() * 0.25;
    this.noiseBurst({ f0: 700 * j, f1: 1500 * j, q: 2.5, dur: 0.16, gain: 0.1, attack: 0.04 }, 0.25);
    this.noiseBurst({ f0: 420, f1: 300, q: 4, dur: 0.07, gain: 0.07, delay: 0.09 }, 0.2);
  }

  /** a single noodle string landing in a bowl */
  strand(clean: boolean) {
    if (!this.ctx) return;
    const j = 0.9 + Math.random() * 0.25;
    this.noiseBurst({ f0: 800 * j, f1: 420, q: 2, dur: 0.09, gain: 0.14, attack: 0.006 }, 0.3);
    this.tone((clean ? 520 : 200) * j, 0.08, 0.1, "sine", 0, (clean ? 220 : 120) * j, 0.2);
  }

  /** a wooden sliding door: a soft scrape on the rail, then a knock when it meets the frame */
  door() {
    if (!this.ctx) return;
    this.noiseBurst({ type: "bandpass", f0: 260, f1: 560, q: 1.6, dur: 0.55, gain: 0.2, attack: 0.12 }, 0.3);
    this.noiseBurst({ type: "lowpass", f0: 180, dur: 0.6, gain: 0.16, attack: 0.15 }, 0.2);
    this.modal([190, 430, 900, 1700], [0.07, 0.045, 0.028, 0.014], [0.5, 0.3, 0.16, 0.07], 0.75, 0.56, 3200, 0.5);
    this.noiseBurst({ f0: 1400, q: 0.9, dur: 0.02, gain: 0.3, delay: 0.56 }, 0.2);
  }

  /** the order timer ran out: another sushi lands on the pillar */
  warn() {
    this.tone(210, 0.14, 0.2, "triangle", 0, 150, 0.3);
    this.tone(158, 0.2, 0.2, "triangle", 0.12, 110, 0.3);
  }

  // ------------------------------------------------------------ music
  musicOn = true;
  private mWant: "zen" | "tempo" | null = null;
  private mTrack: "zen" | "tempo" | null = null;
  private mBus: GainNode | null = null;
  private mTimer: number | null = null;
  private mNext = 0;
  private mStep = 0;
  private mDeg = 7;
  private mDrone: (() => void) | null = null;

  /** zen = light, slow koto and flute; tempo = a driving taiko + shamisen groove */
  playMusic(track: "zen" | "tempo") {
    this.mWant = track;
    this.startMusic();
  }

  stopMusic() {
    this.mWant = null;
    this.haltMusic();
  }

  setMusicOn(on: boolean) {
    this.musicOn = on;
    if (on) this.startMusic();
    else this.haltMusic();
  }

  private startMusic() {
    if (!this.ctx || !this.master || !this.musicOn || !this.mWant) return;
    if (!this.mBus) {
      this.mBus = this.ctx.createGain();
      this.mBus.gain.value = 0.5;
      this.mBus.connect(this.master);
    } else this.mBus.gain.setTargetAtTime(0.5, this.ctx.currentTime, 0.1);
    if (this.mTrack === this.mWant && this.mTimer !== null) return;
    this.haltMusic();
    this.mTrack = this.mWant;
    this.mStep = 0;
    this.mNext = this.ctx.currentTime + 0.2;
    if (this.mTrack === "zen") this.startDrone();
    this.mTimer = window.setInterval(() => this.pump(), 60);
  }

  private haltMusic() {
    if (this.mTimer !== null) {
      window.clearInterval(this.mTimer);
      this.mTimer = null;
    }
    if (this.mDrone) {
      this.mDrone();
      this.mDrone = null;
    }
    this.mTrack = null;
  }

  private pump() {
    const ctx = this.ctx;
    if (!ctx || !this.mTrack) return;
    const stepDur = this.mTrack === "zen" ? 60 / 58 : 60 / 118 / 2;
    if (this.mNext < ctx.currentTime - 0.5) this.mNext = ctx.currentTime + 0.05;
    while (this.mNext < ctx.currentTime + 0.3) {
      this.dest = this.mBus;
      try {
        if (this.mTrack === "zen") this.zenStep(this.mStep, this.mNext);
        else this.tempoStep(this.mStep, this.mNext);
      } finally {
        this.dest = null;
      }
      this.mNext += stepDur;
      this.mStep += 1;
    }
  }

  private startDrone() {
    const ctx = this.ctx;
    if (!ctx || !this.mBus) return;
    const g = ctx.createGain();
    g.gain.value = 0.0001;
    g.gain.setTargetAtTime(0.05, ctx.currentTime, 1.8);
    const nodes: OscillatorNode[] = [];
    for (const f of [73.42, 110, 146.83]) {
      const o = ctx.createOscillator();
      o.type = "sine";
      o.frequency.value = f;
      const og = ctx.createGain();
      og.gain.value = f === 146.83 ? 0.35 : 1;
      o.connect(og);
      og.connect(g);
      o.start();
      nodes.push(o);
    }
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 0.08;
    const lg = ctx.createGain();
    lg.gain.value = 0.02;
    lfo.connect(lg);
    lg.connect(g.gain);
    lfo.start();
    nodes.push(lfo);
    g.connect(this.mBus);
    this.mDrone = () => {
      g.gain.setTargetAtTime(0, ctx.currentTime, 0.5);
      window.setTimeout(() => {
        for (const n of nodes) {
          try {
            n.stop();
          } catch {
            /* already stopped */
          }
        }
      }, 2600);
    };
  }

  /** shakuhachi-like breathy flute note */
  private flute(freq: number, d: number, dur: number, gain: number) {
    const ctx = this.ctx;
    if (!ctx) return;
    const t = ctx.currentTime + d;
    const o = ctx.createOscillator();
    o.type = "sine";
    o.frequency.value = freq;
    const o2 = ctx.createOscillator();
    o2.type = "triangle";
    o2.frequency.value = freq * 2;
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 5.2;
    const lg = ctx.createGain();
    lg.gain.value = freq * 0.012;
    lfo.connect(lg);
    lg.connect(o.frequency);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(gain, t + Math.min(0.35, dur * 0.3));
    g.gain.setValueAtTime(gain, t + dur * 0.7);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    const g2 = ctx.createGain();
    g2.gain.value = 0.18;
    o.connect(g);
    o2.connect(g2);
    g2.connect(g);
    this.route(g, 0.7);
    this.noiseBurst({ type: "bandpass", f0: freq * 2.2, q: 2.5, dur, gain: gain * 0.35, attack: 0.2, delay: d }, 0.6);
    for (const n of [o, o2, lfo]) {
      n.start(t);
      n.stop(t + dur + 0.05);
    }
  }

  /** bright plucked string (shamisen) */
  private shamisen(freq: number, d: number, gain = 0.1) {
    const ctx = this.ctx;
    if (!ctx) return;
    const t = ctx.currentTime + d;
    const o = ctx.createOscillator();
    o.type = "sawtooth";
    o.frequency.setValueAtTime(freq, t);
    const f = ctx.createBiquadFilter();
    f.type = "bandpass";
    f.frequency.setValueAtTime(freq * 4, t);
    f.frequency.exponentialRampToValueAtTime(freq * 1.5, t + 0.2);
    f.Q.value = 1.4;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(gain, t + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.34);
    o.connect(f);
    f.connect(g);
    this.route(g, 0.35);
    o.start(t);
    o.stop(t + 0.4);
    this.noiseBurst({ f0: 2600, q: 1.2, dur: 0.02, gain: gain * 1.2, delay: d }, 0.2);
  }

  private taiko(d: number, v: number) {
    this.tone(150, 0.32, 0.34 * v, "sine", d, 48, 0.3);
    this.noiseBurst({ type: "lowpass", f0: 600, dur: 0.1, gain: 0.22 * v, delay: d }, 0.2);
  }

  /** light zen: a slow pentatonic koto wandering over a soft drone, with a flute phrase now and then */
  private zenStep(n: number, t: number) {
    const ctx = this.ctx;
    if (!ctx) return;
    const d = Math.max(0, t - ctx.currentTime);
    const SC = [0, 2, 5, 7, 9];
    const f = (deg: number) => 146.83 * Math.pow(2, (SC[((deg % 5) + 5) % 5] + 12 * Math.floor(deg / 5)) / 12);
    if (Math.random() < 0.72) {
      const r = Math.random();
      this.mDeg += r < 0.4 ? 1 : r < 0.75 ? -1 : r < 0.88 ? 2 : -2;
      this.mDeg = Math.max(3, Math.min(13, this.mDeg));
      const fr = f(this.mDeg);
      this.tone(fr, 1.7, 0.12, "triangle", d, undefined, 0.7);
      this.tone(fr * 2.01, 0.5, 0.03, "sine", d, undefined, 0.6);
      this.noiseBurst({ f0: 2400, q: 1.2, dur: 0.02, gain: 0.05, delay: d }, 0.3);
    }
    if (n % 4 === 0 && Math.random() < 0.6) {
      this.tone(f(this.mDeg - 5), 2.4, 0.09, "triangle", d, undefined, 0.8);
    }
    if (n % 16 === 8 && Math.random() < 0.75) {
      const base = this.mDeg + 2;
      this.flute(f(base), d, 2.4, 0.05);
      this.flute(f(base + 1), d + 2.5, 2.2, 0.045);
      this.flute(f(base - 1), d + 4.8, 3.2, 0.04);
    }
  }

  /** tempo: taiko + clappers + a repeating shamisen riff in the in-scale (118 bpm, eighth notes) */
  private tempoStep(n: number, t: number) {
    const ctx = this.ctx;
    if (!ctx) return;
    const d = Math.max(0, t - ctx.currentTime);
    const s = n % 32;
    const bar = Math.floor(s / 8);
    const st = s % 8;
    const PHRASES: (number | null)[][] = [
      [12, null, 8, 7, 5, null, 7, 8],
      [12, 13, 12, null, 8, 7, 5, null],
      [0, null, 5, 7, 8, null, 7, 5],
      [7, 8, 12, null, 13, 12, 8, 7],
    ];
    if (st === 0) this.taiko(d, 1);
    if (st === 4) this.taiko(d, 0.7);
    if (bar === 3 && (st === 6 || st === 7)) this.taiko(d, 0.5);
    if (st === 2 || st === 6) this.modal([1900, 3300], [0.02, 0.012], [0.5, 0.3], 0.3, d, 0, 0.2);
    if (st === 0 || st === 4) this.tone(55, 0.4, 0.15, "sine", d, undefined, 0.2);
    const note = PHRASES[bar][st];
    if (note !== null) this.shamisen(220 * Math.pow(2, note / 12), d, 0.1);
    if (s === 0 || s === 16) this.flute(440, d, 1.7, 0.04);
  }

  /** chopsticks touching the water in the glass dish: a soft plink and a little glass ring */
  water(intensity = 0.7) {
    if (!this.ctx) return;
    const v = Math.max(0.2, Math.min(1, intensity));
    const j = 0.9 + Math.random() * 0.25;
    this.tone(720 * j, 0.16, 0.16 * v, "sine", 0, 1500 * j, 0.5);
    this.tone(1180 * j, 0.1, 0.07 * v, "sine", 0.02, 2100 * j, 0.5);
    this.noiseBurst({ type: "bandpass", f0: 1800, f1: 900, q: 1.6, dur: 0.12, gain: 0.12 * v }, 0.4);
    this.modal([2600, 4300], [0.05, 0.03], [0.2, 0.1], 0.35 * v, 0.03, 0, 0.6);
  }

  start() {
    this.tone(660, 0.12, 0.14, "triangle");
    this.tone(880, 0.12, 0.14, "triangle", 0.1);
    this.tone(1320, 0.3, 0.14, "triangle", 0.2);
  }

  finish(good: boolean) {
    const notes = good ? [523, 659, 784, 1047] : [392, 330, 262];
    notes.forEach((n, i) => this.tone(n, 0.4, 0.14, "triangle", i * 0.13, undefined, 0.5));
  }
}
