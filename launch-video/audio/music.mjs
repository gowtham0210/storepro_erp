// Synthesises the music bed and sound effects (no samples, no licences): audio/bed.wav
// Sound effects come from film/cues.js so they stay locked to the picture.
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { DURATION, OFFSET, SFX, WIPE_AT } from '../film/cues.js'

const SR = 44100
const N = Math.round(DURATION * SR)
const music = [new Float32Array(N), new Float32Array(N)]
const fx = [new Float32Array(N), new Float32Array(N)]

let seed = 12345
const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296) * 2 - 1
const TAU = Math.PI * 2
const hz = (m) => 440 * 2 ** ((m - 69) / 12)

function put(bus, t0, samples, gain = 1, pan = 0) {
  const s = Math.round(t0 * SR)
  const l = gain * Math.cos(((pan + 1) * Math.PI) / 4)
  const r = gain * Math.sin(((pan + 1) * Math.PI) / 4)
  for (let i = 0; i < samples.length; i++) {
    const k = s + i
    if (k < 0 || k >= N) continue
    bus[0][k] += samples[i] * l
    bus[1][k] += samples[i] * r
  }
}
const env = (i, n, a = 0.005, r = 0.2) => {
  const t = i / SR, d = n / SR
  return Math.min(1, t / a) * Math.min(1, Math.max(0, (d - t) / r))
}
function tone(freq, dur, { type = 'sine', a = 0.005, r = 0.2, decay = 0, bend = 0, vib = 0 } = {}) {
  const n = Math.round(dur * SR)
  const out = new Float32Array(n)
  let ph = 0
  for (let i = 0; i < n; i++) {
    const t = i / SR
    const f = freq * (1 + bend * Math.exp(-t * 18)) * (1 + vib * Math.sin(TAU * 5 * t))
    ph += (TAU * f) / SR
    let v
    if (type === 'sine') v = Math.sin(ph)
    else if (type === 'square') v = Math.sin(ph) > 0 ? 0.6 : -0.6
    else if (type === 'saw') v = ((ph / TAU) % 1) * 2 - 1
    else if (type === 'tri') v = 2 * Math.abs(((ph / TAU) % 1) * 2 - 1) - 1
    out[i] = v * env(i, n, a, r) * Math.exp(-t * decay)
  }
  return out
}
function noise(dur, { a = 0.002, r = 0.1, decay = 0 } = {}) {
  const n = Math.round(dur * SR)
  const out = new Float32Array(n)
  for (let i = 0; i < n; i++) out[i] = rnd() * env(i, n, a, r) * Math.exp(-(i / SR) * decay)
  return out
}
/** One-pole filters over a buffer. */
function lowpass(x, fc) { const a = 1 - Math.exp((-TAU * fc) / SR); let y = 0; return x.map((v) => (y += a * (v - y))) }
function highpass(x, fc) { const lp = lowpass(x, fc); return x.map((v, i) => v - lp[i]) }
function sweepBand(x, f0, f1) {
  const n = x.length, out = new Float32Array(n); let lp = 0, lp2 = 0
  for (let i = 0; i < n; i++) {
    const f = f0 * (f1 / f0) ** (i / n)
    const a = 1 - Math.exp((-TAU * f) / SR)
    lp += a * (x[i] - lp); lp2 += a * (lp - lp2)
    out[i] = (lp - lp2) * 6
  }
  return out
}

/* ---------------- sound effects ---------------- */
const sounds = {
  tick: () => highpass(noise(0.03, { decay: 90 }), 2500),
  pop: () => tone(520, 0.12, { bend: 1.2, r: 0.08, decay: 14 }),
  blip: () => tone(880, 0.14, { r: 0.1, decay: 10 }),
  tap: () => { const a = tone(160, 0.16, { bend: 1, r: 0.1, decay: 16 }), b = highpass(noise(0.02, { decay: 120 }), 2000); return a.map((v, i) => v + (b[i] ?? 0) * 0.5) },
  click: () => { const a = highpass(noise(0.025, { decay: 110 }), 1800); const b = tone(1800, 0.03, { decay: 80 }); return a.map((v, i) => v * 0.8 + b[i] * 0.4) },
  beep: () => { const a = tone(2400, 0.07, { type: 'square', r: 0.02 }); const b = tone(3000, 0.07, { type: 'square', r: 0.02 }); const out = new Float32Array(Math.round(0.16 * SR)); a.forEach((v, i) => (out[i] += v * 0.35)); b.forEach((v, i) => (out[i + Math.round(0.07 * SR)] += v * 0.35)); return out },
  whoosh: () => sweepBand(noise(0.5, { a: 0.18, r: 0.25 }), 300, 5200).map((v) => v * 0.9),
  glitch: () => {
    const out = new Float32Array(Math.round(0.45 * SR))
    const rum = tone(55, 0.45, { type: 'saw', r: 0.2, decay: 4 })
    for (let k = 0; k < 7; k++) { const burst = noise(0.03, { decay: 40 }); const s = Math.round(k * 0.055 * SR); burst.forEach((v, i) => (out[s + i] += v * (k % 2 ? 0.7 : 1))) }
    rum.forEach((v, i) => (out[i] += v * 0.5))
    return lowpass(out, 6000)
  },
  impact: () => {
    const n = Math.round(1.6 * SR), out = new Float32Array(n)
    const boom = tone(62, 1.6, { bend: 1.8, r: 0.6, decay: 2.2 })
    const hit = lowpass(noise(0.4, { decay: 9 }), 2200)
    for (let i = 0; i < n; i++) out[i] = boom[i] * 1.1 + (hit[i] ?? 0) * 0.6
    return out
  },
  shimmer: () => { const out = new Float32Array(Math.round(1.6 * SR)); [81, 84, 88, 91, 93].forEach((m, k) => { const t = tone(hz(m), 1.2, { decay: 3, r: 0.4, a: 0.01 }); t.forEach((v, i) => (out[i + Math.round(k * 0.06 * SR)] += v * 0.18)) }); return out },
  chime: () => { const out = new Float32Array(Math.round(1.8 * SR)); [[1318.5, 1], [1975.5, 0.55], [2637, 0.35], [3951, 0.15]].forEach(([f, g]) => { const t = tone(f, 1.8, { decay: 2.6, r: 0.5 }); t.forEach((v, i) => (out[i] += v * g * 0.35)) }); return out },
  register: () => {
    const out = new Float32Array(Math.round(1.6 * SR))
    const ka = sweepBand(noise(0.12, { decay: 25 }), 1500, 4500)
    ka.forEach((v, i) => (out[i] += v * 0.6))
    ;[[2093, 0.07], [2637, 0.2]].forEach(([f, d]) => { const t = tone(f, 1.3, { decay: 3.2, r: 0.4 }); t.forEach((v, i) => (out[i + Math.round(d * SR)] += v * 0.38)); const m = sweepBand(noise(0.06, { decay: 40 }), 3000, 6000); m.forEach((v, i) => (out[i + Math.round(d * SR)] += v * 0.4)) })
    return out
  }
}
const sfxGain = { tick: 0.5, pop: 0.35, blip: 0.35, tap: 0.55, click: 0.5, beep: 0.5, whoosh: 0.55, glitch: 0.6, impact: 0.9, shimmer: 0.7, chime: 0.7, register: 0.7 }
const cache = {}
for (const [t, name] of SFX) {
  cache[name] ??= sounds[name]()
  const pan = ['pop', 'tap', 'click'].includes(name) ? ((t * 7.3) % 1) * 0.5 - 0.25 : 0
  put(fx, t + OFFSET, cache[name], sfxGain[name] ?? 0.5, pan)
}
// A reverse swell into each big impact.
for (const t of [13.84, 44.92]) put(fx, t + OFFSET - 0.9, sweepBand(noise(0.9, { a: 0.85, r: 0.02 }), 200, 6000).map((v) => v * 0.5), 0.7)

/* ---------------- music ---------------- */
const BPM = 100, beat = 60 / BPM
const chords = [[57, 60, 64], [53, 57, 60], [48, 52, 55], [55, 59, 62]] // Am F C G
const roots = [45, 41, 36, 43]
const secs = { hook: [0, 6.2], pain: [6.2, 13.8], reveal: [13.8, 19.2], drive: [19.2, 29.2], offline: [29.2, 36.4], stock: [36.4, 45.3], outro: [45.3, DURATION] }
const inSec = (t, s) => t >= secs[s][0] && t < secs[s][1]
const chordAt = (t) => Math.floor(t / (beat * 8)) % 4

// Pads: three detuned saws per note through a lowpass, one chord per two bars.
function pad(t0, dur, notes, gain, bright) {
  const n = Math.round(dur * SR), out = new Float32Array(n)
  for (const m of notes) for (const d of [-0.12, 0, 0.12]) {
    const f = hz(m) * 2 ** (d / 12)
    let ph = rnd() * 3
    for (let i = 0; i < n; i++) { ph += (TAU * f) / SR; out[i] += (((ph / TAU) % 1) * 2 - 1) * 0.06 }
  }
  const lp = lowpass(lowpass(out, bright), bright * 1.2)
  for (let i = 0; i < n; i++) lp[i] *= env(i, n, 1.2, 1.4)
  put(music, t0, lp, gain)
}
for (let t = 0; t < DURATION; t += beat * 8) {
  const c = chordAt(t)
  const loud = inSec(t, 'hook') ? 0.5 : inSec(t, 'pain') ? 0.7 : 1
  const notes = inSec(t, 'pain') ? chords[0].map((m) => m - 12).concat(chords[0]) : chords[c].concat([chords[c][0] + 12])
  pad(t - 0.4, beat * 8 + 1.2, notes, 0.55 * loud, inSec(t, 'offline') ? 900 : 1500)
}
// Bass pulse on the drive/stock/outro sections.
for (let t = 0; t < DURATION; t += beat / 2) {
  const s = ['drive', 'stock', 'outro', 'reveal'].find((x) => inSec(t, x))
  if (!s) continue
  const c = chordAt(t), step = Math.round(t / (beat / 2)) % 8
  if (![0, 3, 4, 6].includes(step)) continue
  put(music, t, tone(hz(roots[c]), beat * 0.45, { type: 'saw', r: 0.1, a: 0.01, decay: 2 }).map((v, i, a) => v * 0.2), 0.8)
}
// Kick + hat + soft snare/clap.
for (let t = 0; t < DURATION; t += beat) {
  const on = ['drive', 'stock', 'outro'].some((x) => inSec(t, x)) && !inSec(t, 'offline')
  if (on) {
    put(music, t, tone(52, 0.28, { bend: 2.4, r: 0.18, decay: 9 }), 0.85)
    put(music, t + beat / 2, highpass(noise(0.05, { decay: 60 }), 7000), 0.22)
    const bar = Math.round(t / beat) % 4
    if (bar === 1 || bar === 3) put(music, t, highpass(lowpass(noise(0.18, { decay: 20 }), 5000), 900), 0.35, 0.1)
  } else if (inSec(t, 'offline') || inSec(t, 'reveal')) {
    if (Math.round(t / beat) % 2 === 0) put(music, t, tone(55, 0.3, { bend: 1.5, r: 0.2, decay: 8 }), 0.35)
  } else if (inSec(t, 'pain')) {
    put(music, t, tone(48, 0.2, { r: 0.12, decay: 14 }), 0.35)
  }
}
// Arpeggio plucks: the sparkle.
for (let t = 0; t < DURATION; t += beat / 2) {
  const s = ['reveal', 'drive', 'stock', 'outro'].find((x) => inSec(t, x))
  if (!s && !inSec(t, 'offline')) continue
  const c = chordAt(t), step = Math.round(t / (beat / 2))
  const notes = chords[c].concat([chords[c][0] + 12, chords[c][1] + 12])
  const m = notes[step % notes.length] + 12
  const g = inSec(t, 'offline') ? 0.1 : s === 'reveal' ? 0.22 : 0.15
  if (inSec(t, 'offline') && step % 2) continue
  put(music, t, tone(hz(m), 0.5, { type: 'tri', r: 0.3, decay: 5.5 }), g, ((step % 4) - 1.5) * 0.25)
}
// Tension riser through the pain section, and the closing chord.
put(music, secs.pain[0] + OFFSET - 0.4, sweepBand(noise(7.6, { a: 7, r: 0.3 }), 150, 4000).map((v) => v * 0.12), 0.6)
put(music, 44.9 + OFFSET, (() => { const out = new Float32Array(Math.round(8 * SR)); [45, 52, 57, 60, 64, 69].forEach((m) => tone(hz(m), 8, { type: 'saw', a: 0.05, r: 4, decay: 0.3 }).forEach((v, i) => (out[i] += v * 0.05))); return lowpass(lowpass(out, 1400), 1800) })(), 0.9)

/* ---------------- duck the music under the voice, then mix ---------------- */
const voStart = OFFSET + 0.1, voEnd = OFFSET + 52.8
for (let i = 0; i < N; i++) {
  const t = i / SR
  const inVo = Math.min(1, Math.max(0, Math.min((t - (voStart - 0.3)) / 0.5, (voEnd + 0.8 - t) / 0.9)))
  const g = 0.9 - inVo * 0.58 // 0.9 alone, 0.32 under narration
  music[0][i] *= g; music[1][i] *= g
}
// Fades.
for (let i = 0; i < N; i++) {
  const t = i / SR, f = Math.min(1, t / 0.4) * Math.min(1, (DURATION - t) / 1.4)
  for (const bus of [music, fx]) { bus[0][i] *= f; bus[1][i] *= f }
}
// A touch of stereo echo on the sound effects.
const d = Math.round(0.18 * SR)
for (let i = d; i < N; i++) { fx[0][i] += fx[1][i - d] * 0.18; fx[1][i] += fx[0][i - d] * 0.18 }

function writeWav(name, bus) {
  let peak = 0
  for (const c of bus) for (const v of c) peak = Math.max(peak, Math.abs(v))
  const norm = 0.98 / Math.max(peak, 1e-6)
  const buf = Buffer.alloc(44 + N * 4)
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + N * 4, 4); buf.write('WAVEfmt ', 8); buf.writeUInt32LE(16, 16)
  buf.writeUInt16LE(1, 20); buf.writeUInt16LE(2, 22); buf.writeUInt32LE(SR, 24); buf.writeUInt32LE(SR * 4, 28)
  buf.writeUInt16LE(4, 32); buf.writeUInt16LE(16, 34); buf.write('data', 36); buf.writeUInt32LE(N * 4, 40)
  for (let i = 0; i < N; i++) for (let c = 0; c < 2; c++) buf.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(bus[c][i] * norm * 32767))), 44 + i * 4 + c * 2)
  writeFileSync(join(import.meta.dirname, name), buf)
  console.log(`${name}: peak ${peak.toFixed(2)} (normalised to 0.98)`)
}
// Separate stems so the voice can sit on top: music is ducked already, effects are not.
writeWav('music.wav', music)
writeWav('fx.wav', fx)
