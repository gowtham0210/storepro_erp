// Encodes out/frames + voiceover + synthesised bed into out/storepro-launch.mp4
import { spawnSync } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { FPS, OFFSET } from './film/cues.js'

mkdirSync('out', { recursive: true })
const delay = Math.round(OFFSET * 1000)
const filter = [
  `[1:a]aformat=channel_layouts=stereo,adelay=${delay}|${delay},highpass=f=80,acompressor=threshold=0.125:ratio=3:attack=5:release=90,volume=1.35[vo]`,
  `[2:a]volume=${process.env.MUSIC ?? 0.4}[mus]`,
  `[3:a]volume=${process.env.FX ?? 0.22}[fx]`,
  `[vo][mus][fx]amix=inputs=3:normalize=0:duration=longest[mix]`,
  `[mix]loudnorm=I=-15:TP=-1.5:LRA=9[a]`
].join(';')
const args = [
  '-y', '-hide_banner', '-loglevel', 'error', '-stats',
  '-framerate', String(FPS), '-i', 'out/frames/f%05d.jpg',
  '-i', 'audio/voiceover.mp3',
  '-i', 'audio/music.wav',
  '-i', 'audio/fx.wav',
  '-filter_complex', filter,
  '-vf', 'scale=in_range=full:out_range=tv:flags=accurate_rnd,format=yuv420p', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709',
  '-map', '0:v', '-map', '[a]',
  '-c:v', 'libx264', '-preset', 'slow', '-crf', '15', '-profile:v', 'high',
  '-c:a', 'aac', '-b:a', '256k', '-ar', '48000',
  '-movflags', '+faststart', '-shortest',
  'out/storepro-launch.mp4'
]
const r = spawnSync('ffmpeg', args, { stdio: 'inherit' })
process.exit(r.status ?? 1)
