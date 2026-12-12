// Shared by the film (browser) and the audio script (node): every moment that has a sound.
export const FPS = 30
export const DURATION = 56
/** The voiceover file starts this many seconds into the film. */
export const OFFSET = 0.5
/** Voiceover time -> film time. */
export const vo = (t) => t + OFFSET

/** Scene change midpoints (where the wipe covers the screen), in voiceover time. */
export const WIPE_AT = [5.7, 13.28, 18.68, 28.7, 35.88, 44.8]

export const SCAN_AT = [19.3, 19.8, 20.25, 20.7, 21.1, 21.5]
export const CHIP_AT = [22.0, 22.56, 23.36, 24.32]
export const FEATURE_AT = [38.24, 39.57, 40.24, 41.4, 42.44]

/** [voiceover time, sound name] */
export const SFX = [
  ...[0.35, 0.95, 1.55].map((t) => [t, 'tick']),
  ...[1.8, 2.05, 2.3, 2.55, 2.8, 3.05, 3.3].map((t) => [t, 'pop']),
  [3.95, 'blip'],
  [5.04, 'glitch'],
  ...[5.92, 7.28, 8.56, 10.88].map((t) => [t, 'tap']),
  ...WIPE_AT.map((t) => [t - 0.22, 'whoosh']),
  [13.84, 'impact'],
  [14.9, 'shimmer'],
  [17.6, 'chime'],
  ...SCAN_AT.map((t) => [t, 'beep']),
  ...CHIP_AT.map((t) => [t, 'pop']),
  [25.05, 'register'],
  [27.76, 'click'],
  [29.45, 'glitch'],
  [30.5, 'chime'],
  [32.9, 'click'],
  [34.9, 'tick'],
  ...FEATURE_AT.map((t) => [t, 'tap']),
  [44.92, 'impact'],
  ...[47.9, 49.6, 49.9, 50.2].map((t) => [t, 'pop']),
  [51.0, 'chime']
]
