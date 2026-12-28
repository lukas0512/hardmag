// The sound under our stories and motion covers: club loops in the post's own genre, synthesised here note by
// note. Nobody's record, so nothing to license and nothing for Instagram to mute. A track we have permission
// for (music.ts) always goes first.
// Each genre has its own kick, drums, bass, harmony and tempo; key and patterns change with the seed (the
// post's slug), so two stories in a row don't sound the same. It starts with the full groove (people decide in
// a second), opens up, drops out for a bar and comes back.
import fs from "node:fs";
import path from "node:path";

const SR = 44100;
export type Style = "HOUSE" | "TECHNO" | "HARD TECHNO" | "FAST GROOVE" | "BOUNCY" | "MINIMAL" | "CALM";
export const STYLE_BPM: Record<Style, number> = { HOUSE: 124, TECHNO: 134, "HARD TECHNO": 150, "FAST GROOVE": 146, BOUNCY: 152, MINIMAL: 126, CALM: 100 };

type Buf = Float32Array;
type Stereo = [Buf, Buf];
const TAU = 2 * Math.PI;
const midi = (n: number) => 440 * 2 ** ((n - 69) / 12);

function rng(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function biquad(x: Buf, type: "lp" | "hp" | "bp", f: number, q = 0.707): Buf {
  const w = (TAU * Math.min(f, SR * 0.45)) / SR, c = Math.cos(w), al = Math.sin(w) / (2 * q), a0 = 1 + al, a1 = -2 * c, a2 = 1 - al;
  const [b0, b1, b2] = type === "lp" ? [(1 - c) / 2, 1 - c, (1 - c) / 2] : type === "hp" ? [(1 + c) / 2, -(1 + c), (1 + c) / 2] : [al, 0, -al];
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < x.length; i++) {
    const v = x[i], y = (b0 * v + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2) / a0;
    x2 = x1; x1 = v; y2 = y1; y1 = y; x[i] = y;
  }
  return x;
}
const make = (secs: number, fn: (t: number, i: number) => number): Buf => {
  const b = new Float32Array(Math.max(1, Math.round(secs * SR)));
  for (let i = 0; i < b.length; i++) b[i] = fn(i / SR, i);
  const fade = Math.min(b.length, 220); // no clicks at the end of a voice
  for (let i = 0; i < fade; i++) b[b.length - 1 - i] *= i / fade;
  return b;
};
// A resonant low-pass that moves (Chamberlin, twice oversampled): the filter of acid lines, stabs and basses.
function sweep(x: Buf, cutoff: (t: number) => number, res: number): Buf {
  let low = 0, band = 0;
  for (let i = 0; i < x.length; i++) {
    const f = 2 * Math.sin((Math.PI * Math.min(9000, cutoff(i / SR))) / (SR * 2));
    for (let k = 0; k < 2; k++) { low += f * band; band += f * (x[i] - low - res * band); }
    x[i] = low;
  }
  return x;
}
const saw = (f: number, phase = 0) => { let p = phase; return () => { p = (p + f / SR) % 1; const d = f / SR; let v = 2 * p - 1; if (p < d) { const t = p / d; v -= t + t - t * t - 1; } else if (p > 1 - d) { const t = (p - 1) / d; v -= t * t + t + t + 1; } return v; }; }; // band-limited (polyBLEP): no digital fizz

// Room: eight combs and four all-passes a side (the classic Freeverb tunings).
function reverb(input: Stereo, size: number, damp: number): Stereo {
  const combs = [1116, 1188, 1277, 1356, 1422, 1491, 1557, 1617], alls = [556, 441, 341, 225];
  return [0, 1].map((ch) => {
    const x = input[ch], out = new Float32Array(x.length);
    for (const c of combs) {
      const d = new Float32Array(c + ch * 23); let k = 0, s = 0;
      for (let i = 0; i < x.length; i++) { const y = d[k]; s = y * (1 - damp) + s * damp; d[k] = x[i] * 0.03 + s * size; k = (k + 1) % d.length; out[i] += y; }
    }
    for (const a of alls) {
      const d = new Float32Array(a + ch * 23); let k = 0;
      for (let i = 0; i < out.length; i++) { const y = d[k], v = out[i]; d[k] = v + y * 0.5; out[i] = y - v; k = (k + 1) % d.length; }
    }
    return out;
  }) as Stereo;
}

export function makeGroove(file: string, style: Style, beats: number, seedText = "", loop = false): string {
  const seed = [...seedText].reduce((a, c) => (Math.imul(a, 31) + c.charCodeAt(0)) >>> 0, 7);
  const r = rng(seed), pick = <T>(xs: T[]): T => xs[Math.floor(r() * xs.length) % xs.length];
  const bpm = STYLE_BPM[style], beat = 60 / bpm, six = beat / 4, bars = Math.ceil(beats / 4);
  const n = Math.round(beats * beat * SR);
  const stereo = (): Stereo => [new Float32Array(n), new Float32Array(n)];
  const put = (bus: Buf, v: Buf, at: number, g: number) => {
    const o = Math.round(at * SR);
    for (let i = 0; i < v.length; i++) { const k = o + i; if (k < n) bus[k] += v[i] * g; else if (loop) bus[k % n] += v[i] * g; }
  };
  const put2 = (bus: Stereo, v: Buf, at: number, g: number, pan = 0) => { put(bus[0], v, at, g * Math.min(1, 1 - pan)); put(bus[1], v, at, g * Math.min(1, 1 + pan)); };
  const swing = style === "HOUSE" ? 0.16 : style === "MINIMAL" ? 0.12 : style === "FAST GROOVE" ? 0.07 : 0;
  const when = (bar: number, step: number) => (bar * 16 + step) * six + (step % 2 ? swing * six : 0);

  const root = 41 + (seed % 5); // F1 to A1 an octave up: felt on a system, hinted at on a phone
  const kicks: number[] = [], drums = stereo(), wet = stereo(), echo = stereo(), synth = stereo(), kickBus = new Float32Array(n), bass = new Float32Array(n);

  /* ----- voices ----- */
  const noise = (secs: number) => make(secs, () => r() * 2 - 1);
  const env = (b: Buf, f: (t: number) => number) => { for (let i = 0; i < b.length; i++) b[i] *= f(i / SR); return b; };
  const K = { HOUSE: [48, 150, 0.2, 1.7], TECHNO: [46, 190, 0.17, 2.6], "HARD TECHNO": [50, 260, 0.17, 7], "FAST GROOVE": [50, 210, 0.13, 3], BOUNCY: [52, 240, 0.12, 3.6], MINIMAL: [50, 140, 0.13, 1.5], CALM: [44, 90, 0.2, 1.2] }[style];
  let ph = 0;
  const tick = env(biquad(noise(0.02), "bp", style === "HOUSE" || style === "MINIMAL" ? 2600 : 3900, 0.8), (t) => Math.exp(-t / 0.003));
  const kick = make(0.4, (t, i) => {
    ph += (TAU * (K[0] + K[1] * Math.exp(-t / 0.028) + 520 * Math.exp(-t / 0.0045))) / SR;
    const e = Math.min(1, t / 0.0008) * Math.exp(-t / K[2]);
    return Math.tanh(K[3] * Math.sin(ph) * e) / Math.tanh(K[3]) * 0.9 + 0.35 * (tick[i] ?? 0);
  });
  // Cymbals: six square waves that don't agree with each other, plus air. That clang is what a drum machine's hats are.
  const metal = (secs: number, decay: number, hp: number) => {
    const fs6 = [205.3, 304.4, 369.6, 522.7, 540, 800].map((f) => f * 1.94 * (0.99 + 0.02 * r()));
    const b = make(secs, (t) => fs6.reduce((s, f) => s + (Math.sin(TAU * f * t) >= 0 ? 1 : -1), 0) / 6 * 0.6 + (r() * 2 - 1) * 0.5);
    return env(biquad(biquad(b, "hp", hp, 0.9), "hp", hp * 0.8), (t) => Math.min(1, t / 0.0008) * Math.exp(-t / decay));
  };
  const hats = [0, 1, 2].map(() => metal(0.08, 0.014 + 0.006 * r(), 7600)), open = metal(0.32, 0.09, 6400), ride = metal(0.5, 0.17, 5200);
  const shaker = env(biquad(noise(0.09), "bp", 6800, 1.1), (t) => Math.min(1, t / 0.012) * Math.exp(-t / 0.022));
  const clapL = [0, 1].map(() => env(biquad(biquad(noise(0.3), "bp", 1500, 0.9), "hp", 700), (t) => [0, 0.01, 0.021].reduce((s, k) => s + (t >= k ? Math.exp(-(t - k) / 0.0035) : 0), 0) * 0.7 + (t > 0.028 ? 0.7 * Math.exp(-(t - 0.028) / 0.06) : 0)));
  const rim = make(0.06, (t) => (Math.sin(TAU * 1720 * t) * 0.6 + Math.sin(TAU * 980 * t) * 0.5) * Math.exp(-t / 0.008));
  const drum = (f: number, d = 0.09) => { let p = 0; return make(0.3, (t) => { p += (TAU * f * (1 + 0.7 * Math.exp(-t / 0.018))) / SR; return Math.tanh(1.6 * Math.sin(p) * Math.exp(-t / d)); }); };

  const bassNote = (m: number, len: number, bright: number, drive = 1.6) => {
    const f = midi(m), a = saw(f), sub = (t: number) => Math.sin(TAU * f * t);
    const b = sweep(make(len, () => a() * 0.7), (t) => 90 + bright * Math.exp(-t / 0.07), 0.5);
    for (let i = 0; i < b.length; i++) { const t = i / SR; b[i] = Math.tanh(drive * (b[i] + 0.75 * sub(t))) * Math.min(1, t / 0.003) * Math.min(1, (len - t) / 0.012); }
    return b;
  };
  // The bounce: a short metallic pluck off the beat (frequency modulation, like the old workstation organs).
  const donk = (m: number) => { const f = midi(m); return make(six * 1.9, (t) => Math.tanh(1.8 * Math.sin(TAU * f * t + 3.4 * Math.exp(-t / 0.035) * Math.sin(TAU * f * 2 * t)) * Math.exp(-t / 0.1)) * Math.min(1, t / 0.001)); };
  const chord = (notes: number[], len: number, cut: number, decay: number, res = 0.6): Stereo => [0, 1].map((c) => {
    const os = notes.flatMap((m) => [saw(midi(m) * 2 ** ((c ? 7 : -7) / 1200), r()), saw(midi(m) * 2 ** ((c ? -4 : 4) / 1200), r())]);
    return env(sweep(make(len, () => os.reduce((s, o) => s + o(), 0) / os.length), (t) => 240 + cut * Math.exp(-t / (decay * 0.7)), res), (t) => Math.min(1, t / 0.002) * Math.exp(-t / decay));
  }) as Stereo;
  const organ = (notes: number[], len: number): Buf => make(len, (t) => notes.reduce((s, m) => { const f = midi(m); return s + Math.sin(TAU * f * t + 1.5 * Math.exp(-t / 0.05) * Math.sin(TAU * f * t)) + 0.35 * Math.sin(TAU * 2 * f * t) + 0.18 * Math.sin(TAU * 3 * f * t); }, 0) / notes.length * Math.min(1, t / 0.003) * Math.exp(-t / 0.16));

  /* ----- patterns ----- */
  const has = (xs: number[], s: number) => xs.includes(s);
  const minor = [0, 3, 7, 10], line = [0, 0, 3, 0, 7, 0, 10, 12];
  const prog = { HOUSE: pick([[0, 5, -2, 3], [0, 0, 5, 3], [0, -4, 3, -2]]), CALM: [0, -4, 3, -2] }[style as "HOUSE" | "CALM"] ?? [0, 0, 0, 0];
  const houseChord = pick([[3, 6, 11], [0, 3, 6, 10], [3, 8, 14]]), houseBass = pick([[0, 3, 6, 10, 13], [2, 5, 8, 11, 14], [0, 3, 7, 10, 14]]);
  const stabAt = pick([[3, 11], [6, 14], [3, 6, 14], [2, 10]]);
  const acid = Array.from({ length: 16 }, (_, i) => ({ on: r() < 0.78, note: pick(line), accent: r() < 0.3, slide: r() < 0.2 && i > 0 }));
  const toms = Array.from({ length: 16 }, (_, i) => (i % 4 && r() < 0.62 ? pick([0, 1, 2]) : -1));
  const donkNotes = pick([[0, 0, 3, 0], [0, 0, 0, -2], [0, 3, 0, 5]]);
  const plinks = Array.from({ length: 16 }, (_, i) => (r() < 0.24 && i % 4 ? pick([0, 3, 7, 10, 12]) : -1));
  const tomV = [drum(midi(root + 12), 0.07), drum(midi(root + 19), 0.06), drum(midi(root + 24), 0.05)];
  const cache = new Map<string, Buf | Stereo>();
  const once = <T extends Buf | Stereo>(k: string, f: () => T): T => { if (!cache.has(k)) cache.set(k, f()); return cache.get(k) as T; };
  const chordAt = (c: Stereo, t: number, g: number, room: number, tail: number) => { for (const s of [0, 1] as const) { put(synth[s], c[s], t, g); put(wet[s], c[s], t, g * room); put(echo[s], c[s], t, g * tail); } };
  const clap = (t: number, g: number) => { for (const s of [0, 1] as const) { put(drums[s], clapL[s], t, g); put(wet[s], clapL[s], t, g * 0.35); } };

  for (let bar = 0; bar < bars; bar++) {
    const half = Math.max(2, Math.floor(bars / 2)), late = bar >= half, brk = bars >= 6 && bar === half - 1; // one bar without the kick, then everything
    const deg = prog[bar % prog.length];
    for (let s = 0; s < 16; s++) {
      const t = when(bar, s), on = s % 4 === 0, off = s % 4 === 2, hum = 0.85 + 0.3 * r();
      if (style !== "CALM") {
        if (on && !(brk && s >= 4)) { put(kickBus, kick, t, 1); kicks.push(t); }
      } else if (s === 0 || s === 10) { put(kickBus, kick, t, 0.5); kicks.push(t); }
      switch (style) {
        case "HOUSE": {
          if (off) put2(drums, open, t, 0.42, 0.12);
          put2(drums, shaker, t, (s % 2 ? 0.5 : 0.28) * hum, -0.3);
          if (s === 4 || s === 12) clap(t, 0.8);
          if (late && (s === 7 || s === 15) && r() < 0.7) put2(drums, rim, t, 0.25, 0.35);
          if (has(houseChord, s)) { const c = once(`o${deg}`, () => organ([0, 3, 7, 10, 14].map((x) => root + 24 + deg + x), 0.42)); put2(synth, c, t, 0.62); put2(wet, c, t, 0.3); if (late) put2(echo, c, t, 0.22); }
          if (!brk && has(houseBass, s)) put(bass, once(`b${deg}${s === 14}`, () => bassNote(root + deg + (s === 14 ? 12 : 0), six * 1.6, 620)), t, 0.85);
          break;
        }
        case "TECHNO": case "HARD TECHNO": {
          const hard = style === "HARD TECHNO";
          if (off) put2(drums, open, t, hard ? 0.5 : 0.42, 0.1);
          if (!on) put2(drums, hats[s % 3], t, (off ? 0.2 : 0.34) * hum, s % 8 > 3 ? 0.3 : -0.3);
          if (late && !brk && on) put2(drums, ride, t, 0.2, -0.2);
          if ((s === 4 || s === 12) && (hard || late)) clap(t, hard ? 0.75 : 0.5);
          if (!on && !brk) put(bass, once(`r${s % 4}`, () => bassNote(root, six * 0.95, hard ? 420 : 170, hard ? 3 : 1.5)), t, [0, 0.55, 0.85, 0.7][s % 4]); // the rumble between the kicks
          if (hard) {
            const a = acid[s];
            if (a.on && (late || bar % 2 === 1 || brk)) { const open2 = 700 + 2200 * ((bar + s / 16) / bars), v = once(`a${bar}${s}`, () => { const o = saw(midi(root + 12 + a.note)); const b = sweep(make(six * (a.slide ? 1.7 : 0.9), () => o()), (x) => 180 + open2 * (a.accent ? 1.7 : 1) * Math.exp(-x / 0.055), 0.16); for (let i = 0; i < b.length; i++) b[i] = Math.tanh(2.6 * b[i]); return b; }); put2(synth, v, t, 0.3); put2(echo, v, t, 0.1); }
          } else if (has(stabAt, s)) chordAt(once(`s${late}`, () => chord([0, 3, 7, 10].map((x) => root + 24 + x), 0.5, late ? 2400 : 1100, 0.12)), t, 0.75, 0.5, 0.55);
          break;
        }
        case "FAST GROOVE": {
          if (off) put2(drums, open, t, 0.42, 0.1);
          put2(drums, hats[s % 3], t, (s % 2 ? 0.36 : 0.18) * hum, s % 4 === 1 ? -0.35 : 0.35);
          if (toms[s] >= 0) { put2(drums, tomV[toms[s]], t, 0.55 * hum, [-0.4, 0.1, 0.45][toms[s]]); put2(wet, tomV[toms[s]], t, 0.12); }
          if (s === 4 || s === 12) clap(t, 0.55);
          if (has([3, 7, 10, 13], s) && late) put2(drums, rim, t, 0.35, -0.3);
          if (!on && !brk) put(bass, once(`g${s % 4 === 2}`, () => bassNote(root + (s % 4 === 2 ? 12 : 0), six * 0.7, 380, 2)), t, [0, 0.6, 0.8, 0.6][s % 4]);
          if (has(stabAt, s) && (late || bar % 2 === 1)) chordAt(once("fs", () => chord([0, 7, 12].map((x) => root + 24 + x), 0.22, 2600, 0.06)), t, 0.55, 0.3, 0.35);
          break;
        }
        case "BOUNCY": {
          if (off) { put2(drums, open, t, 0.4, 0.1); if (!brk) { const d = once(`d${donkNotes[bar % 4]}`, () => donk(root + 12 + donkNotes[bar % 4])); put(bass, d, t, 0.95); put2(synth, d, t, 0.22); } }
          else if (!on) put2(drums, hats[s % 3], t, 0.28 * hum, 0.3);
          if (s === 4 || s === 12) clap(t, 0.8);
          if (has(late ? [0, 3, 6, 8, 11, 14] : [3, 11], s)) chordAt(once(`h${donkNotes[bar % 4]}`, () => chord([0, 3, 7, 12].map((x) => root + 24 + donkNotes[bar % 4] + x), 0.3, 4200, 0.09, 0.5)), t, 0.6, 0.35, 0.25);
          break;
        }
        case "MINIMAL": {
          if (off) put2(drums, hats[1], t, 0.5, 0.2);
          if (s % 2) put2(drums, shaker, t, 0.4 * hum, -0.35);
          if (s === 4 || s === 12) { put2(drums, rim, t, 0.5); put2(wet, rim, t, 0.3); }
          if (plinks[s] >= 0 && (late || bar > 0)) { const v = once(`p${plinks[s]}`, () => { const f = midi(root + 36 + plinks[s]); return make(0.25, (x) => Math.sin(TAU * f * x + 1.2 * Math.exp(-x / 0.02) * Math.sin(TAU * 2.76 * f * x)) * Math.exp(-x / 0.045)); }); put2(synth, v, t, 0.3, s % 8 > 3 ? 0.4 : -0.4); put2(echo, v, t, 0.3); }
          if (!brk && has([2, 6, 7, 10, 14], s)) put(bass, once(`m${s === 7}`, () => bassNote(root + (s === 7 ? 10 : 0), six * 1.3, 240, 1.3)), t, 0.85);
          if (s === 3 && bar % 2) chordAt(once("mc", () => chord(minor.map((x) => root + 24 + x), 0.6, 900, 0.16)), t, 0.45, 0.6, 0.6);
          break;
        }
        case "CALM": {
          if (s === 0) { const c = once(`c${deg}`, () => chord([0, 7, 10, 15].map((x) => root + 12 + deg + x), beat * 4.2, 260, 1.6, 0.9)); for (const k of [0, 1] as const) for (let i = 0; i < c[k].length && !cache.has(`done${deg}${k}`); i++) c[k][i] *= Math.min(1, i / (0.35 * SR)); cache.set(`done${deg}0`, c); cache.set(`done${deg}1`, c); chordAt(c, t, 0.95, 0.9, 0.15); put(bass, once(`cb${deg}`, () => make(beat * 3.8, (x) => Math.sin(TAU * midi(root + deg) * x) * Math.min(1, x / 0.08) * Math.exp(-x / 1.4))), t, 0.6); }
          if (plinks[s] >= 0 && s % 2 === 0) { const v = once(`q${plinks[s]}`, () => { const f = midi(root + 36 + plinks[s]); return make(1, (x) => (Math.sin(TAU * f * x) + 0.2 * Math.sin(TAU * 2 * f * x)) * Math.min(1, x / 0.004) * Math.exp(-x / 0.28)); }); put2(synth, v, t, 0.14, s > 7 ? 0.4 : -0.4); put2(echo, v, t, 0.3); }
        }
      }
      // The way into the drop: a roll that climbs through the last half bar of the break.
      if (brk && s >= 8 && style !== "CALM" && style !== "MINIMAL") for (const k of [0, 1] as const) { put(drums[k], clapL[k], t, 0.15 + 0.05 * (s - 8)); if (s >= 12) put(drums[k], clapL[k], t + six / 2, 0.15 + 0.05 * (s - 8)); }
    }
  }
  if (style !== "CALM" && !loop) { const crash = metal(1.6, 0.45, 4200); put2(drums, crash, Math.max(2, Math.floor(bars / 2)) * 4 * beat, 0.3); put2(wet, crash, Math.max(2, Math.floor(bars / 2)) * 4 * beat, 0.15); }

  /* ----- the mix ----- */
  const D = Math.round(3 * six * SR); // dotted echo, bouncing from side to side and darker each time
  for (let pass = 0; pass < (loop ? 2 : 1); pass++) for (let i = 0; i < n; i++) { const j = i - D; if (j < 0 && !loop) continue; const k = (j + n) % n; if (pass) continue; echo[0][i] += 0.45 * echo[1][k]; echo[1][i] += 0.45 * echo[0][k]; }
  for (const c of [0, 1] as const) { biquad(echo[c], "lp", 3800); biquad(echo[c], "hp", 280); for (let i = 0; i < n; i++) wet[c][i] += 0.25 * echo[c][i]; biquad(wet[c], "hp", 220); }
  // Air: most people hear this on a phone, which plays the hats, the clap and the edge of the synths, not the sub.
  const air = (b: Buf, f: number, g: number) => { const h = biquad(Float32Array.from(b), "hp", f); for (let i = 0; i < n; i++) b[i] += g * h[i]; };
  const lift = { HOUSE: 1.5, TECHNO: 1.8, "HARD TECHNO": 1.4, "FAST GROOVE": 1.8, BOUNCY: 1.5, MINIMAL: 2, CALM: 0.5 }[style];
  for (const c of [0, 1] as const) { air(drums[c], 3000, lift); air(synth[c], 1800, style === "CALM" ? 1.5 : 1.1); }
  air(kickBus, 2500, 0.8);
  let room = reverb(loop ? (wet.map((b) => { const d = new Float32Array(2 * n); d.set(b); d.set(b, n); return d; }) as Stereo) : wet, style === "CALM" ? 0.9 : 0.8, 0.35);
  if (loop) room = room.map((b) => b.slice(n)) as Stereo; // second time round: the tail of the end rings over the start
  biquad(bass, "lp", style === "BOUNCY" ? 2600 : 1100);
  const bassGain = { HOUSE: 0.5, TECHNO: 0.42, "HARD TECHNO": 0.45, "FAST GROOVE": 0.42, BOUNCY: 0.5, MINIMAL: 0.5, CALM: 0.5 }[style], push = style === "HARD TECHNO" ? 1.7 : style === "CALM" ? 1 : 1.25;
  const out = stereo();
  let k = 0, peak = 0;
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    while (k + 1 < kicks.length && kicks[k + 1] <= t) k++;
    const since = kicks.length && t >= kicks[k] ? t - kicks[k] : 9, duck = Math.exp(-since / 0.09) * Math.min(1, since < 9 ? 1 : 0);
    for (const c of [0, 1] as const) {
      const x = kickBus[i] * 0.8 + bass[i] * bassGain * (1 - 0.85 * duck) + drums[c][i] * 0.62 * (1 - 0.2 * duck) + (synth[c][i] * 0.8 + echo[c][i] * 0.5 + room[c][i] * 1.1) * (1 - 0.55 * duck);
      out[c][i] = Math.tanh(push * x);
    }
  }
  for (const c of [0, 1] as const) { biquad(out[c], "hp", 28); for (let i = 0; i < n; i++) peak = Math.max(peak, Math.abs(out[c][i])); }
  const gain = 0.74 / (peak || 1), fadeOut = loop ? 0 : Math.round(0.7 * SR);
  const pcm = Buffer.alloc(44 + n * 4);
  pcm.write("RIFF", 0); pcm.writeUInt32LE(36 + n * 4, 4); pcm.write("WAVEfmt ", 8); pcm.writeUInt32LE(16, 16); pcm.writeUInt16LE(1, 20); pcm.writeUInt16LE(2, 22);
  pcm.writeUInt32LE(SR, 24); pcm.writeUInt32LE(SR * 4, 28); pcm.writeUInt16LE(4, 32); pcm.writeUInt16LE(16, 34); pcm.write("data", 36); pcm.writeUInt32LE(n * 4, 40);
  for (let i = 0; i < n; i++) {
    const g = gain * (fadeOut ? Math.min(1, (n - i) / fadeOut) : 1);
    for (const c of [0, 1] as const) pcm.writeInt16LE(Math.round(Math.max(-1, Math.min(1, out[c][i] * g)) * 32767), 44 + i * 4 + c * 2);
  }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, pcm);
  return file;
}

// node src/groove.ts [DIR]: one sample of each genre, to listen to.
if (process.argv[1]?.endsWith("groove.ts")) {
  const dir = process.argv[2] ?? "out/grooves";
  for (const s of Object.keys(STYLE_BPM) as Style[]) console.log(makeGroove(path.join(dir, `${s.toLowerCase().replace(/ /g, "-")}.wav`), s, 32, "sample"));
}
