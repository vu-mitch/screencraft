import type { ChildProcessWithoutNullStreams } from 'node:child_process'
import { isEncoderAvailable, spawnFfmpeg } from './ffmpeg'

interface EncoderProfile {
  name: string
  args: string[]
  /** Software encoding cannot keep up with 4K60, so it captures at reduced size and rate. */
  software: boolean
}

const HARDWARE_ENCODERS: EncoderProfile[] = [
  { name: 'h264_nvenc', args: ['-c:v', 'h264_nvenc', '-preset', 'p4', '-rc', 'vbr', '-cq', '19', '-b:v', '0'], software: false },
  { name: 'h264_amf', args: ['-c:v', 'h264_amf', '-quality', 'quality', '-rc', 'cqp', '-qp_i', '18', '-qp_p', '20'], software: false },
  { name: 'h264_qsv', args: ['-c:v', 'h264_qsv', '-global_quality', '20'], software: false }
]

const SOFTWARE_ENCODER: EncoderProfile = {
  name: 'libx264',
  args: ['-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '18'],
  software: true
}

let encoderPromise: Promise<EncoderProfile> | null = null

function pickEncoder(): Promise<EncoderProfile> {
  encoderPromise ??= (async () => {
    for (const profile of HARDWARE_ENCODERS) {
      if (await isEncoderAvailable(profile.name)) return profile
    }
    return SOFTWARE_ENCODER
  })()
  return encoderPromise
}

/** Warms up encoder detection so the first recording starts without delay. */
export function prepareScreenRecorder(): void {
  void pickEncoder()
}

/**
 * Records a monitor via the Desktop Duplication API. Unlike Chromium's capturer this
 * can exclude the system cursor, which the editor replaces with a smoothed one.
 */
export class ScreenRecorder {
  private proc: ChildProcessWithoutNullStreams | null = null
  private exited: Promise<number | null> | null = null

  async start(outputIndex: number, file: string): Promise<void> {
    const encoder = await pickEncoder()
    const fps = encoder.software ? 30 : 60
    const filters = ['hwdownload', 'format=bgra']
    if (encoder.software) filters.push("scale='min(1920,iw)':-2")

    const proc = spawnFfmpeg([
      '-loglevel', 'error',
      '-stats',
      '-f', 'lavfi',
      '-i', `ddagrab=output_idx=${outputIndex}:framerate=${fps}:draw_mouse=0`,
      '-vf', filters.join(','),
      ...encoder.args,
      '-pix_fmt', 'yuv420p',
      // Short GOPs keep the file frame-accurately seekable for the editor without re-encoding.
      '-g', '15',
      file
    ])
    this.proc = proc
    this.exited = new Promise((resolve) => proc.on('close', resolve))

    let stderr = ''
    await new Promise<void>((resolve, reject) => {
      const onData = (d: Buffer): void => {
        stderr += d.toString()
        if (stderr.includes('frame=')) {
          proc.stderr.off('data', onData)
          resolve()
        }
      }
      proc.stderr.on('data', onData)
      proc.on('error', reject)
      void this.exited!.then((code) => reject(new Error(`Bildschirmaufnahme fehlgeschlagen (${code}): ${stderr.slice(-1500)}`)))
    })
    // Keep draining stderr so ffmpeg never blocks on a full pipe.
    proc.stderr.resume()
  }

  async stop(): Promise<void> {
    if (!this.proc) return
    this.proc.stdin.write('q')
    this.proc.stdin.end()
    const timeout = setTimeout(() => this.proc?.kill(), 10_000)
    await this.exited
    clearTimeout(timeout)
    this.proc = null
  }
}
