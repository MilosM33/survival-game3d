// Fully procedural sound: every effect is synthesised with WebAudio so the
// game ships without audio files.

type Loop = { gain: GainNode; src: AudioScheduledSourceNode[]; target: number };

export class Audio {
  ctx: AudioContext | null = null;
  master!: GainNode;
  volume = 0.7;
  private noiseBuf!: AudioBuffer;
  private loops = new Map<string, Loop>();

  init() {
    if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume(); return; }
    const AC = window.AudioContext || (window as any).webkitAudioContext;
    if (!AC) return;
    this.ctx = new AC();
    this.master = this.ctx.createGain();
    this.master.gain.value = this.volume;
    this.master.connect(this.ctx.destination);
    const len = this.ctx.sampleRate * 2;
    this.noiseBuf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const d = this.noiseBuf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    this.makeLoops();
  }

  setVolume(v: number) {
    this.volume = v;
    if (this.ctx) this.master.gain.value = v;
  }

  private noise(): AudioBufferSourceNode {
    const s = this.ctx!.createBufferSource();
    s.buffer = this.noiseBuf;
    s.loop = true;
    return s;
  }

  private makeLoops() {
    const c = this.ctx!;
    const mk = (name: string, build: (g: GainNode) => AudioScheduledSourceNode[]) => {
      const g = c.createGain();
      g.gain.value = 0;
      g.connect(this.master);
      const src = build(g);
      src.forEach((s) => s.start());
      this.loops.set(name, { gain: g, src, target: 0 });
    };
    // surf: low-passed noise with a slow swell
    mk('surf', (g) => {
      const n = this.noise();
      const f = c.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 500;
      const lfo = c.createOscillator(); lfo.frequency.value = 0.12;
      const lg = c.createGain(); lg.gain.value = 300;
      lfo.connect(lg); lg.connect(f.frequency);
      n.connect(f); f.connect(g);
      return [n, lfo];
    });
    mk('wind', (g) => {
      const n = this.noise();
      const f = c.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 700; f.Q.value = 0.6;
      const lfo = c.createOscillator(); lfo.frequency.value = 0.07;
      const lg = c.createGain(); lg.gain.value = 400;
      lfo.connect(lg); lg.connect(f.frequency);
      n.connect(f); f.connect(g);
      return [n, lfo];
    });
    mk('rain', (g) => {
      const n = this.noise();
      const f = c.createBiquadFilter(); f.type = 'highpass'; f.frequency.value = 2500;
      n.connect(f); f.connect(g);
      return [n];
    });
    mk('fire', (g) => {
      const n = this.noise();
      const f = c.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 1800; f.Q.value = 1.5;
      const am = c.createGain(); am.gain.value = 0.5;
      const lfo = c.createOscillator(); lfo.type = 'square'; lfo.frequency.value = 13;
      const lg = c.createGain(); lg.gain.value = 0.5;
      lfo.connect(lg); lg.connect(am.gain);
      n.connect(f); f.connect(am); am.connect(g);
      return [n, lfo];
    });
    mk('insects', (g) => {
      const o = c.createOscillator(); o.frequency.value = 4200; o.type = 'triangle';
      const am = c.createGain(); am.gain.value = 0;
      const lfo = c.createOscillator(); lfo.frequency.value = 18;
      const lg = c.createGain(); lg.gain.value = 0.5;
      lfo.connect(lg); lg.connect(am.gain);
      o.connect(am); am.connect(g);
      return [o, lfo];
    });
    mk('rotor', (g) => {
      const n = this.noise();
      const f = c.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 220;
      const am = c.createGain(); am.gain.value = 0.4;
      const lfo = c.createOscillator(); lfo.type = 'sawtooth'; lfo.frequency.value = 11;
      const lg = c.createGain(); lg.gain.value = 0.6;
      lfo.connect(lg); lg.connect(am.gain);
      n.connect(f); f.connect(am); am.connect(g);
      return [n, lfo];
    });
    mk('engine', (g) => {
      const o = c.createOscillator(); o.type = 'sawtooth'; o.frequency.value = 62;
      const o2 = c.createOscillator(); o2.type = 'sawtooth'; o2.frequency.value = 64.5;
      const f = c.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 300;
      o.connect(f); o2.connect(f); f.connect(g);
      return [o, o2];
    });
    mk('generator', (g) => {
      const o = c.createOscillator(); o.type = 'square'; o.frequency.value = 48;
      const f = c.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 180;
      o.connect(f); f.connect(g);
      return [o];
    });
    mk('static', (g) => {
      const n = this.noise();
      const f = c.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 3000; f.Q.value = 0.4;
      n.connect(f); f.connect(g);
      return [n];
    });
  }

  /** Set the target volume of a looping ambience (smoothed). */
  loop(name: string, v: number) {
    const l = this.loops.get(name);
    if (!l || !this.ctx) return;
    if (Math.abs(l.target - v) < 0.005) return;
    l.target = v;
    l.gain.gain.setTargetAtTime(v, this.ctx.currentTime, 0.4);
  }

  stopAllLoops() {
    for (const k of this.loops.keys()) this.loop(k, 0);
  }

  private env(g: GainNode, t: number, a: number, peak: number, d: number) {
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(peak, t + a);
    g.gain.exponentialRampToValueAtTime(0.0001, t + a + d);
  }

  private burst(opts: { freq: number; q?: number; type?: BiquadFilterType; dur: number; vol: number; attack?: number; delay?: number }) {
    if (!this.ctx) return;
    const c = this.ctx;
    const t = c.currentTime + (opts.delay ?? 0);
    const n = this.noise();
    const f = c.createBiquadFilter(); f.type = opts.type ?? 'bandpass'; f.frequency.value = opts.freq; f.Q.value = opts.q ?? 1;
    const g = c.createGain();
    this.env(g, t, opts.attack ?? 0.005, opts.vol, opts.dur);
    n.connect(f); f.connect(g); g.connect(this.master);
    n.start(t, Math.random()); n.stop(t + opts.dur + 0.1);
  }

  private tone(opts: { freq: number; to?: number; type?: OscillatorType; dur: number; vol: number; delay?: number; attack?: number }) {
    if (!this.ctx) return;
    const c = this.ctx;
    const t = c.currentTime + (opts.delay ?? 0);
    const o = c.createOscillator(); o.type = opts.type ?? 'sine';
    o.frequency.setValueAtTime(opts.freq, t);
    if (opts.to) o.frequency.exponentialRampToValueAtTime(opts.to, t + opts.dur);
    const g = c.createGain();
    this.env(g, t, opts.attack ?? 0.01, opts.vol, opts.dur);
    o.connect(g); g.connect(this.master);
    o.start(t); o.stop(t + opts.dur + 0.1);
  }

  play(name: string) {
    if (!this.ctx) return;
    switch (name) {
      case 'step_sand': this.burst({ freq: 900, dur: 0.08, vol: 0.06, type: 'lowpass' }); break;
      case 'step_grass': this.burst({ freq: 1800, dur: 0.07, vol: 0.05, q: 0.8 }); break;
      case 'step_water': this.burst({ freq: 600, dur: 0.18, vol: 0.08, q: 0.7 }); break;
      case 'chop': this.burst({ freq: 300, dur: 0.12, vol: 0.4, q: 2 }); this.tone({ freq: 140, to: 80, dur: 0.1, vol: 0.2, type: 'triangle' }); break;
      case 'clang': this.tone({ freq: 900, to: 700, dur: 0.25, vol: 0.12, type: 'square' }); this.burst({ freq: 4000, dur: 0.08, vol: 0.15 }); break;
      case 'swing': this.burst({ freq: 1200, dur: 0.12, vol: 0.06, attack: 0.04 }); break;
      case 'hit': this.burst({ freq: 400, dur: 0.1, vol: 0.3, q: 1 }); break;
      case 'pickup': this.tone({ freq: 660, to: 990, dur: 0.09, vol: 0.12, type: 'triangle' }); break;
      case 'craft': this.tone({ freq: 520, dur: 0.08, vol: 0.12, type: 'triangle' }); this.tone({ freq: 780, dur: 0.12, vol: 0.12, type: 'triangle', delay: 0.09 }); break;
      case 'build': for (let i = 0; i < 3; i++) this.burst({ freq: 350, dur: 0.08, vol: 0.3, q: 2, delay: i * 0.15 }); break;
      case 'eat': for (let i = 0; i < 3; i++) this.burst({ freq: 1500, dur: 0.05, vol: 0.12, delay: i * 0.12 }); break;
      case 'drink': for (let i = 0; i < 3; i++) this.tone({ freq: 300 + i * 40, to: 500, dur: 0.08, vol: 0.12, delay: i * 0.15 }); break;
      case 'hurt': this.tone({ freq: 220, to: 120, dur: 0.25, vol: 0.25, type: 'sawtooth' }); break;
      case 'ui': this.tone({ freq: 880, dur: 0.04, vol: 0.06, type: 'triangle' }); break;
      case 'deny': this.tone({ freq: 200, dur: 0.12, vol: 0.12, type: 'square' }); break;
      case 'splash': this.burst({ freq: 800, dur: 0.5, vol: 0.3, q: 0.5 }); break;
      case 'grunt': this.tone({ freq: 110, to: 70, dur: 0.3, vol: 0.3, type: 'sawtooth' }); break;
      case 'bark': this.tone({ freq: 420, to: 260, dur: 0.12, vol: 0.25, type: 'sawtooth' }); this.tone({ freq: 420, to: 260, dur: 0.12, vol: 0.2, type: 'sawtooth', delay: 0.22 }); break;
      case 'howl': this.tone({ freq: 380, to: 620, dur: 1.4, vol: 0.12, type: 'sine', attack: 0.4 }); break;
      case 'flare': this.burst({ freq: 200, dur: 0.6, vol: 0.6, type: 'lowpass' }); this.tone({ freq: 1200, to: 300, dur: 1.2, vol: 0.08, type: 'sawtooth' }); break;
      case 'ignite': this.burst({ freq: 2500, dur: 0.5, vol: 0.2, attack: 0.1 }); break;
      case 'gen_start': for (let i = 0; i < 4; i++) this.tone({ freq: 50 + i * 6, dur: 0.18, vol: 0.3, type: 'square', delay: i * 0.25 }); break;
      case 'thunder': this.burst({ freq: 120, dur: 2.5, vol: 0.7, type: 'lowpass', attack: 0.05 }); break;
      case 'alarm': for (let i = 0; i < 4; i++) this.tone({ freq: 880, dur: 0.15, vol: 0.12, type: 'square', delay: i * 0.35 }); break;
      case 'impact': this.burst({ freq: 150, dur: 2.0, vol: 1.0, type: 'lowpass' }); this.burst({ freq: 3000, dur: 0.8, vol: 0.4 }); break;
      case 'metal_creak': this.tone({ freq: 160, to: 120, dur: 1.2, vol: 0.08, type: 'sawtooth', attack: 0.3 }); break;
      case 'radio_beep': this.tone({ freq: 1000, dur: 0.2, vol: 0.12, type: 'sine' }); break;
      case 'objective': [523, 659, 784].forEach((f, i) => this.tone({ freq: f, dur: 0.35, vol: 0.1, type: 'triangle', delay: i * 0.12 })); break;
      case 'victory': [392, 523, 659, 784, 1046].forEach((f, i) => this.tone({ freq: f, dur: 0.9, vol: 0.1, type: 'triangle', delay: i * 0.2 })); break;
      case 'sleep': [392, 330, 262].forEach((f, i) => this.tone({ freq: f, dur: 0.6, vol: 0.08, delay: i * 0.3 })); break;
      case 'shark': this.tone({ freq: 70, to: 55, dur: 1.5, vol: 0.3, type: 'sawtooth', attack: 0.3 }); this.tone({ freq: 74, to: 58, dur: 1.5, vol: 0.3, type: 'sawtooth', attack: 0.3, delay: 0.6 }); break;
      case 'crack': this.burst({ freq: 600, dur: 0.4, vol: 0.5, q: 0.8 }); break;
    }
  }
}

export const audio = new Audio();
