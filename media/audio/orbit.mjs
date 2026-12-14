// Original AT Fire Sync score. node orbit.mjs <seconds> [cue seconds...] > orbit.f32
// Output: stereo float32 little-endian PCM, 48 kHz. No samples or dependencies.
const seconds = Number(process.argv[2])
if (!(seconds >= 18 && seconds <= 40)) throw Error('Expected 18–40 seconds')
const rate = 48000
const frames = Math.round(seconds * rate)
const mix = new Float32Array(frames * 2)
const beat = seconds / 48
const tau = Math.PI * 2
const wave = (phase) => Math.sin(tau * phase)
const hz = (note) => 440 * 2 ** ((note - 69) / 12)
let seed = 1931
function noise() {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
  return seed / 2147483648 - 1
}

function voice(start, duration, pan, level, sound) {
  const first = Math.round(start * rate)
  const length = Math.min(Math.ceil(duration * rate), frames - first)
  const left = level * Math.sqrt(1 - pan)
  const right = level * Math.sqrt(1 + pan)
  for (let i = 0; i < length; i++) {
    const t = i / rate
    const x = sound(t) * Math.min(1, t * 600, (length - i) / 500)
    mix[2 * (first + i)] += x * left
    mix[2 * (first + i) + 1] += x * right
  }
}

// Felt mallets with a bell overtone and a short, alternating stereo echo.
function chime(start, note, volume, pan = 0) {
  const f = hz(note)
  for (const [offset, gain, position] of [
    [0, 1, pan],
    [0.75, 0.19, -0.5],
    [1.5, 0.09, 0.52],
  ]) {
    voice(
      start + offset * beat,
      1.8,
      position,
      volume * gain,
      (t) =>
        (1 - Math.exp(-260 * t)) *
        Math.exp(-3.9 * t) *
        (wave(f * t + 0.12 * wave(2 * f * t) * Math.exp(-15 * t)) +
          0.18 * wave(3.007 * f * t) * Math.exp(-8 * t)),
    )
  }
}

const chords = [
  [38, 57, 61, 64, 66],
  [33, 56, 59, 61, 64],
  [30, 52, 57, 61, 68],
  [40, 56, 59, 64, 66],
  [38, 54, 57, 61, 64],
  [33, 52, 59, 61, 64],
  [35, 54, 57, 61, 62],
  [40, 56, 59, 64, 68],
  [38, 57, 61, 64, 66],
  [30, 57, 61, 64, 68],
  [40, 56, 59, 64, 66],
  [33, 52, 57, 59, 61, 64],
]
for (const [bar, [root, ...notes]] of chords.entries()) {
  const start = bar * 4 * beat
  for (const [i, note] of notes.entries()) {
    const f = hz(note)
    voice(
      start,
      5.7 * beat,
      i % 2 ? 0.55 : -0.55,
      0.042,
      (t) =>
        Math.min(1, t / 0.26) *
        Math.exp(-3.6 * Math.max(0, t - 3.65 * beat)) *
        (wave(f * t) + 0.56 * wave(f * 1.004 * t) + 0.13 * wave(f * 2 * t)),
    )
  }
  for (const b of bar === 11 ? [0] : [0, 2.5]) {
    const f = hz(root)
    voice(
      start + b * beat,
      (b ? 1.45 : 2.4) * beat,
      0,
      0.18,
      (t) => Math.min(1, t / 0.045) * Math.exp(-1.65 * t) * (wave(f * t) + 0.4 * wave(2 * f * t)),
    )
  }
  if (bar > 0 && bar < 11) {
    for (const b of [0, 2, ...(bar % 2 ? [] : [3.5])]) {
      voice(
        start + b * beat,
        0.38,
        0,
        0.38,
        (t) => Math.exp(-12 * t) * wave(55 * t + 2.3 * (1 - Math.exp(-38 * t))),
      )
    }
    for (const b of [1, 3]) {
      let prev = 0
      voice(start + b * beat + 0.012, 0.19, 0.08, 0.11, (t) => {
        prev += 0.38 * (noise() - prev)
        return (prev + 0.24 * wave(202 * t)) * Math.exp(-24 * t)
      })
    }
    for (const b of [0.5, 1.5, 2.5, 3.5]) {
      let prev = 0
      voice(start + b * beat, 0.1, -0.32, 0.032, (t) => {
        const n = noise()
        const out = (n - prev) * Math.exp(-48 * t)
        prev = n
        return out
      })
    }
  }
  if (bar < 11) {
    const motif = bar % 2 ? [2, 1, 0, 1] : [0, 1, 3, 2]
    for (const [j, b] of [0, 0.75, 1.5, 3].entries()) {
      chime(start + b * beat, notes[motif[j]] + 12, j === 0 ? 0.105 : 0.082, (j - 1.5) * 0.23)
    }
  } else {
    for (const [i, note] of [64, 69, 73, 76].entries()) chime(start + i * 0.095, note, 0.105)
  }
}

// Brief filtered air swells leading into the title changes.
for (const cue of process.argv.slice(3).map(Number)) {
  if (cue < 0.5 || cue >= seconds) throw Error('Invalid cue')
  let slow = 0,
    fast = 0
  voice(cue - 0.5, 0.82, 0, 0.085, (t) => {
    const n = noise()
    slow += (n - slow) * 0.016
    fast += (n - fast) * (0.03 + 0.16 * t)
    return (fast - slow) * Math.exp(-42 * (t - 0.46) ** 2)
  })
}
for (let i = 0; i < mix.length; i++) {
  const fade = Math.min(1, (mix.length - i) / (rate * 1.75))
  mix[i] = Math.tanh(mix[i] * 1.45) * fade
}
process.stdout.write(Buffer.from(mix.buffer))
