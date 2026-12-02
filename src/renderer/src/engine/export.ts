import { ArrayBufferTarget, Muxer } from 'mp4-muxer'
import type { Project } from '../../../shared/types'
import type { Motion } from './motion'
import { PersonMatte } from './personMatte'
import { renderFrame } from './render'

const RESOLUTIONS = {
  '720p': [1280, 720],
  '1080p': [1920, 1080],
  '4k': [3840, 2160]
} as const

const AVC_CODECS = ['avc1.640034', 'avc1.640033', 'avc1.64002a', 'avc1.4d0034']

async function loadVideo(url: string): Promise<HTMLVideoElement> {
  const video = document.createElement('video')
  video.muted = true
  video.preload = 'auto'
  video.src = url
  await new Promise<void>((resolve, reject) => {
    video.onloadeddata = () => resolve()
    video.onerror = () => reject(new Error(`Video konnte nicht geladen werden: ${url}`))
  })
  return video
}

function seek(video: HTMLVideoElement, t: number): Promise<void> {
  const target = Math.min(t, Math.max(0, video.duration - 0.001))
  if (Math.abs(video.currentTime - target) < 1e-4) return Promise.resolve()
  return new Promise((resolve) => {
    video.addEventListener('seeked', () => resolve(), { once: true })
    video.currentTime = target
  })
}

async function pickEncoderConfig(width: number, height: number, fps: number): Promise<VideoEncoderConfig> {
  for (const codec of AVC_CODECS) {
    const config: VideoEncoderConfig = {
      codec,
      width,
      height,
      framerate: fps,
      bitrate: Math.round(width * height * fps * 0.12),
      avc: { format: 'avc' }
    }
    const { supported } = await VideoEncoder.isConfigSupported(config)
    if (supported) return config
  }
  throw new Error(`Kein H.264-Encoder für ${width}x${height} verfügbar`)
}

export async function exportProject(
  project: Project,
  motion: Motion,
  media: { screenUrl: string; cameraUrl: string | null },
  onProgress: (fraction: number) => void,
  signal: AbortSignal
): Promise<ArrayBuffer> {
  const [width, height] = RESOLUTIONS[project.settings.export.resolution]
  const fps = project.settings.export.fps

  const screen = await loadVideo(media.screenUrl)
  const camera = media.cameraUrl ? await loadVideo(media.cameraUrl) : null
  const matte = camera && project.settings.camera.shape === 'cutout' ? await PersonMatte.create() : null
  const canvas = new OffscreenCanvas(width, height)
  const ctx = canvas.getContext('2d')!

  const muxer = new Muxer({
    target: new ArrayBufferTarget(),
    video: { codec: 'avc', width, height, frameRate: fps },
    fastStart: 'in-memory'
  })
  let encoderError: Error | null = null
  const encoder = new VideoEncoder({
    output: (chunk, meta) => muxer.addVideoChunk(chunk, meta),
    error: (e) => (encoderError = e)
  })
  encoder.configure(await pickEncoderConfig(width, height, fps))

  const { start, end } = project.trim
  const frameCount = Math.max(1, Math.ceil((end - start) * fps))
  try {
    for (let i = 0; i < frameCount; i++) {
      if (signal.aborted) throw new DOMException('Export abgebrochen', 'AbortError')
      if (encoderError) throw encoderError

      const t = start + i / fps
      await Promise.all([seek(screen, t), camera ? seek(camera, t) : Promise.resolve()])
      renderFrame(ctx, width, height, t, project, motion, {
        screen,
        camera,
        cameraMatte: matte && camera ? matte.process(camera, camera.videoWidth, camera.videoHeight, t) : null,
        cameraWidth: camera?.videoWidth ?? 0,
        cameraHeight: camera?.videoHeight ?? 0
      })

      const frame = new VideoFrame(canvas, { timestamp: Math.round((i * 1e6) / fps), duration: Math.round(1e6 / fps) })
      encoder.encode(frame, { keyFrame: i % (fps * 2) === 0 })
      frame.close()
      while (encoder.encodeQueueSize > 6) await new Promise((r) => setTimeout(r, 2))
      onProgress((i + 1) / frameCount)
    }
    await encoder.flush()
  } finally {
    if (encoder.state !== 'closed') encoder.close()
    matte?.close()
    screen.removeAttribute('src')
    camera?.removeAttribute('src')
  }
  muxer.finalize()
  return muxer.target.buffer
}
