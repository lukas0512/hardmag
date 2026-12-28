// The sound of our reels: a club loop synthesised here, sample by sample. It is nobody's record, so there
// is nothing to license and nothing for Instagram to mute. A permitted track by the artist (music.ts) is
// still the better choice when we have one.
// Arranged to the reel's scenes, so the cuts land on the music: the hook rides kick, hats and a stab; the
// facts add bass and clap; our take is the break (no kick, a pad opening up, a riser, a roll); the end card
// is the drop. The key and the stab pattern change with the seed (the post's slug), so two reels in a row
// do not sound the same.
import fs from "node:fs";
import path from "node:path";

const SR = 44100;
type Scene = { kind: "hook" | "fact" | "take" | "end"; beats: number };

function rng(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Second-order filter (RBJ cookbook), in place.
function biquad(x: Float32Array, type: "lp" | "hp" | "bp", f: number, q = 0.707): Float32Array {
  const w = (2 * Math.PI * f) / SR, c = Math.cos(w), al = Math.sin(w) / (2 * q);
  const a0 = 1 + al, a1 = -2 * c, a2 = 1 - al;
  const [b0, b1, b2] = type === "lp" ? [(1 - c) / 2, 1 - c, (1 - c) / 2] : type === "hp" ? [(1 + c) / 2, -(1 + c), (1 + c) / 2] : [al, 0, -al];
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < x.length; i++) {
    const v = x[i], y = (b0 * v + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2) / a0;
    x2 = x1; x1 = v; y2 = y1; y1 = y; x[i] = y;
  }
  return x;
}

const voice = (secs: number, fn: (t: number) => number) => {
  const b = new Float32Array(Math.round(secs * SR));
  for (let i = 0; i < b.length; i++) b[i] = fn(i / SR);
  return b;
};
const shape = (b: Float32Array, env: (t: number) => number) => {
  for (let i = 0; i < b.length; i++) b[i] *= env(i / SR);
  return b;
};
const add = (bus: Float32Array, v: Float32Array, at: number, gain: number) => {
  const o = Math.round(at * SR);
  for (let i = 0; i < v.length && o + i < bus.length; i++) bus[o + i] += v[i] * gain;
};

export function makeBeat(file: string, bpm: number, scenes: Scene[], seedText = "", sound = "TECHNO"): string {
  const calm = sound === "CALM", soft = sound === "HOUSE" || sound === "MINIMAL"; // calm: no drums, only the pad and the chords
  const seed = [...seedText].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7);
  const r = rng(seed);
  const beat = 60 / bpm, six = beat / 4;
  const beats = scenes.reduce((n, s) => n + s.beats, 0);
  const n = Math.round(beats * beat * SR);
  const bus = () => [new Float32Array(n), new Float32Array(n)] as const;
  const kickBus = new Float32Array(n), bassBus = new Float32Array(n);
  const hats = bus(), claps = bus(), stabs = bus(), pad = bus(), fx = bus();
  const root = [43.65, 46.25, 49.0, 55.0][seed % 4]; // F, F#, G, A: low enough to be felt, high enough for a phone to hint at
  const pattern = [[3, 6, 11, 14], [2, 6, 10, 14], [3, 7, 10, 13]][(seed >>> 3) % 3];

  // Voices. Noise voices come in pairs (left, right) so the top end has width.
  const noise = (secs: number) => voice(secs, () => r() * 2 - 1);
  // The kick: a sine that falls from a knock to a sub, driven hard, with a click on top. Most people hear
  // a reel through a phone, which plays nothing under 150 Hz: the knock and the click are the kick there.
  let ph = 0, ph1 = 0;
  const click = shape(biquad(noise(0.02), "bp", 3800, 0.9), (t) => Math.exp(-t / 0.0035));
  const kick = voice(0.42, (t) => {
    ph += (2 * Math.PI * (50 + 170 * Math.exp(-t / 0.032) + 500 * Math.exp(-t / 0.005))) / SR;
    ph1 += (2 * Math.PI * (150 + 160 * Math.exp(-t / 0.02))) / SR;
    const env = Math.min(1, t / 0.001) * Math.exp(-t / 0.12) * Math.min(1, (0.42 - t) / 0.05);
    const body = Math.tanh(4 * Math.sin(ph) * env) / Math.tanh(4);
    return 0.78 * body + 0.5 * Math.sin(ph1) * Math.exp(-t / 0.045) + 0.5 * (click[Math.round(t * SR)] ?? 0);
  });
  const pair = (make: () => Float32Array) => [make(), make()] as const;
  const hatClosed = pair(() => shape(biquad(noise(0.09), "hp", 7000, 0.8), (t) => Math.exp(-t / 0.016)));
  const hatOpen = pair(() => shape(biquad(noise(0.3), "hp", 5200, 0.8), (t) => Math.min(1, t / 0.002) * Math.exp(-t / 0.065)));
  const clapEnv = (t: number) => [0, 0.011, 0.023].reduce((s, k) => s + (t >= k ? Math.exp(-(t - k) / 0.004) : 0), 0) * 0.8 + (t >= 0.03 ? 0.75 * Math.exp(-(t - 0.03) / 0.085) : 0);
  const clap = pair(() => shape(biquad(biquad(noise(0.4), "bp", 1900, 0.8), "hp", 600), clapEnv));
  const bassNote = voice(six * 0.96, (t) => {
    const env = Math.min(1, t / 0.004) * Math.exp(-t / 0.085) * Math.min(1, (six * 0.96 - t) / 0.006);
    return Math.tanh(1.7 * (Math.sin(2 * Math.PI * root * t) + 0.45 * Math.sin(4 * Math.PI * root * t))) * env;
  });
  // The stab: a minor chord of detuned saws through a filter that snaps shut.
  const stab = (base: number) => {
    const freqs = (soft ? [1, 2 ** (3 / 12), 2 ** (7 / 12), 2 ** (10 / 12)] : [1, 2 ** (3 / 12), 2 ** (7 / 12)]).flatMap((m) => [base * m * 2 ** (-8 / 1200), base * m * 2 ** (8 / 1200)]);
    const phs = freqs.map(() => r());
    let l1 = 0, l2 = 0;
    return voice(0.5, (t) => {
      let x = 0;
      for (let k = 0; k < freqs.length; k++) x += 2 * (phs[k] = (phs[k] + freqs[k] / SR) % 1) - 1;
      const a = 1 - Math.exp((-2 * Math.PI * (420 + (soft || calm ? 1900 : 5200) * Math.exp(-t / (soft || calm ? 0.16 : 0.08)))) / SR);
      l1 += a * (x / freqs.length - l1);
      l2 += a * (l1 - l2);
      return l2 * Math.min(1, t / 0.002) * Math.exp(-t / 0.13) * 2;
    });
  };
  const stabLow = pair(() => stab(root * 4)), stabHigh = pair(() => stab(root * 8));
  let ph2 = 0;
  const boom = voice(1.5, (t) => {
    ph2 += (2 * Math.PI * (38 + 45 * Math.exp(-t / 0.08))) / SR;
    return Math.sin(ph2) * Math.exp(-t / 0.42) * Math.min(1, (1.5 - t) / 0.2);
  });
  const crash = pair(() => shape(biquad(noise(1.8), "hp", 4200, 0.7), (t) => Math.min(1, t / 0.003) * Math.exp(-t / 0.45)));

  // The arrangement, beat by beat.
  const kicks: number[] = [];
  let at = 0, firstFact = true;
  for (const s of scenes) {
    const start = at * beat, len = s.beats * beat;
    const full = s.kind === "fact" || s.kind === "end";
    if (!calm && (s.kind === "end" || at === 0)) {
      add(fx[0], boom, start, at === 0 ? 0.4 : 0.8); add(fx[1], boom, start, at === 0 ? 0.4 : 0.8);
      add(fx[0], crash[0], start, at === 0 ? 0.16 : 0.3); add(fx[1], crash[1], start, at === 0 ? 0.16 : 0.3);
    }
    if (!calm && s.kind === "fact" && firstFact) { add(fx[0], crash[0], start, 0.2); add(fx[1], crash[1], start, 0.2); firstFact = false; }
    for (let b = 0; b < s.beats; b++) {
      const g = at + b, t = g * beat, inBar = g % 4;
      if (!calm && s.kind !== "take") { add(kickBus, kick, t, 0.95); kicks.push(t); }
      for (let j = 0; j < 4; j++) {
        const tj = t + (j + (soft && j % 2 ? 0.16 : 0)) * six, step = inBar * 4 + j;
        const quiet = s.kind === "take" ? 0.55 : 1;
        if (calm) { if (inBar === 0 && j === 0 && s.kind !== "take") for (const c of [0, 1]) add(stabs[c], stabLow[c], tj, 0.9); continue; }
        if (j === 2) for (const c of [0, 1]) add(hats[c], hatOpen[c], tj, 0.8 * quiet);
        else if (j !== 0 || full) for (const c of [0, 1]) add(hats[c], hatClosed[c], tj, (j === 0 ? 0.22 : full ? 0.5 : 0.32) * quiet);
        if (full && j > 0) add(bassBus, bassNote, tj, (soft ? [0, 0, 1, 0.45] : [0, 0.7, 1, 0.85])[j]);
        const hits = s.kind === "hook" ? pattern.slice(0, 2) : pattern;
        if (s.kind !== "take" && hits.includes(step)) for (const c of [0, 1]) add(stabs[c], s.kind === "end" && step === pattern[3] ? stabHigh[c] : stabLow[c], tj, 1.25);
      }
      if (!calm && full && (inBar === 1 || inBar === 3)) for (const c of [0, 1]) add(claps[c], clap[c], t, 0.95);
    }
    if (s.kind === "take") {
      // The break: one last stab left to echo, a pad that opens, a riser, and a roll into the drop.
      for (const c of [0, 1]) add(stabs[c], stabHigh[c], start, 1);
      const phs = [r(), r(), r(), r()], fr = [root * 2, root * 2 * 2 ** (7 / 12), root * 4 * 2 ** (-6 / 1200), root * 4 * 2 ** (3 / 12)];
      let l1 = 0, l2 = 0, low = 0, band = 0;
      const o = Math.round(start * SR), m = Math.round(len * SR);
      for (let i = 0; i < m && o + i < n; i++) {
        const t = i / SR, p = t / len;
        let x = 0;
        for (let k = 0; k < 4; k++) x += 2 * (phs[k] = (phs[k] + fr[k] / SR) % 1) - 1;
        const a = 1 - Math.exp((-2 * Math.PI * (180 * Math.pow(18, p))) / SR);
        l1 += a * (x / 4 - l1); l2 += a * (l1 - l2);
        const gate = 0.35 + 0.65 * Math.exp(-((t / six) % 1) * six / 0.05);
        const v = l2 * gate * (0.25 + 0.5 * p) * Math.min(1, t / 0.02) * Math.min(1, (len - t) / 0.01);
        pad[0][o + i] += v; pad[1][o + i] += v;
        // Riser: noise through a band-pass that climbs (Chamberlin state-variable filter).
        const f = 2 * Math.sin((Math.PI * 320 * Math.pow(19, p)) / SR);
        low += f * band; const high = (r() * 2 - 1) - low - 0.55 * band; band += f * high;
        const rise = band * Math.pow(p, 1.6) * 0.3 * Math.min(1, (len - t) / 0.008);
        fx[0][o + i] += rise; fx[1][o + i] += rise;
      }
      if (!calm) for (let k = 0; k < 4; k++) for (const c of [0, 1]) add(claps[c], clap[c], start + len - 2 * beat + k * six, 0.25 + 0.08 * k);
      if (!calm) for (let k = 0; k < 8; k++) for (const c of [0, 1]) add(claps[c], clap[c], start + len - beat + k * (six / 2), 0.5 + 0.06 * k);
    }
    at += s.beats;
  }

  // Echo on the stabs: three sixteenths later, bouncing between the sides.
  const D = Math.round(3 * six * SR);
  for (let i = D; i < n; i++) { stabs[0][i] += 0.38 * stabs[1][i - D]; stabs[1][i] += 0.38 * stabs[0][i - D]; }
  biquad(bassBus, "lp", 230);
  // Everything ducks under the kick, which is what makes a loop pump.
  const out = [new Float32Array(n), new Float32Array(n)];
  let k = 0, peak = 0;
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    while (k + 1 < kicks.length && kicks[k + 1] <= t) k++;
    const since = kicks.length && t >= kicks[k] ? t - kicks[k] : 9;
    const duck = Math.exp(-since / 0.11);
    for (const c of [0, 1]) {
      const x = kickBus[i] * 0.85 + bassBus[i] * 0.5 * (1 - 0.8 * duck) + hats[c][i] * (1 - 0.25 * duck) + claps[c][i] + stabs[c][i] * (1 - 0.45 * duck) + pad[c][i] * 1.6 + fx[c][i] * (1 - 0.4 * duck);
      out[c][i] = Math.tanh(1.1 * x);
      peak = Math.max(peak, Math.abs(out[c][i]));
    }
  }
  const gain = 0.75 / (peak || 1), fade = Math.round(0.012 * SR);
  const pcm = Buffer.alloc(44 + n * 4);
  pcm.write("RIFF", 0); pcm.writeUInt32LE(36 + n * 4, 4); pcm.write("WAVEfmt ", 8); pcm.writeUInt32LE(16, 16); pcm.writeUInt16LE(1, 20); pcm.writeUInt16LE(2, 22);
  pcm.writeUInt32LE(SR, 24); pcm.writeUInt32LE(SR * 4, 28); pcm.writeUInt16LE(4, 32); pcm.writeUInt16LE(16, 34); pcm.write("data", 36); pcm.writeUInt32LE(n * 4, 40);
  for (let i = 0; i < n; i++) {
    const edge = Math.min(1, (n - i) / fade);
    for (const c of [0, 1]) pcm.writeInt16LE(Math.round(Math.max(-1, Math.min(1, out[c][i] * gain * edge)) * 32767), 44 + i * 4 + c * 2);
  }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, pcm);
  return file;
}
