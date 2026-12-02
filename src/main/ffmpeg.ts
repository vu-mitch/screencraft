import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import ffmpegStatic from 'ffmpeg-static'

// Binaries cannot be executed from inside an asar archive.
const ffmpegPath = (ffmpegStatic ?? 'ffmpeg').replace('app.asar', 'app.asar.unpacked')

export function spawnFfmpeg(args: string[]): ChildProcessWithoutNullStreams {
  return spawn(ffmpegPath, ['-hide_banner', '-y', ...args])
}

function run(args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    const proc = spawnFfmpeg(args)
    let stderr = ''
    proc.stderr.on('data', (d) => (stderr += d.toString()))
    proc.on('error', reject)
    proc.on('close', (code) =>
      code === 0 ? resolve(stderr) : reject(new Error(`ffmpeg exited with ${code}: ${stderr.slice(-2000)}`))
    )
  })
}

export interface VideoInfo {
  duration: number
  width: number
  height: number
}

export async function probe(file: string): Promise<VideoInfo> {
  // `ffmpeg -i` without output exits non-zero but still prints the stream info.
  const out = await run(['-i', file, '-map', '0:v:0', '-c', 'copy', '-f', 'null', '-'])
  const d = /Duration: (\d+):(\d+):([\d.]+)/.exec(out)
  const s = /Video: .*?, (\d{2,5})x(\d{2,5})/.exec(out)
  if (!d || !s) throw new Error(`Could not probe ${file}`)
  return {
    duration: Number(d[1]) * 3600 + Number(d[2]) * 60 + Number(d[3]),
    width: Number(s[1]),
    height: Number(s[2])
  }
}

export async function isEncoderAvailable(encoder: string): Promise<boolean> {
  try {
    await run(['-loglevel', 'error', '-f', 'lavfi', '-i', 'color=black:s=256x256:d=0.1', '-c:v', encoder, '-f', 'null', '-'])
    return true
  } catch {
    return false
  }
}

export async function remuxToMp4(input: string, output: string): Promise<void> {
  await run(['-loglevel', 'error', '-i', input, '-c', 'copy', '-movflags', '+faststart', output])
}

/** Converts a recording into a seekable H.264 MP4 with short GOPs for frame-accurate editing. */
export async function toEditableMp4(input: string, output: string): Promise<void> {
  await run([
    '-loglevel', 'error',
    '-i', input,
    '-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2',
    '-c:v', 'libx264',
    '-preset', 'veryfast',
    '-crf', '16',
    '-pix_fmt', 'yuv420p',
    '-g', '15',
    '-an',
    '-movflags', '+faststart',
    output
  ])
}

export async function mp4ToGif(input: string, output: string): Promise<void> {
  await run([
    '-loglevel', 'error',
    '-i', input,
    '-vf', 'fps=15,scale=960:-1:flags=lanczos,split[a][b];[a]palettegen[p];[b][p]paletteuse',
    output
  ])
}
