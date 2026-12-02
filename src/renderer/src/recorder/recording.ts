import type { Project, RecordingTarget } from '../../../shared/types'

const MIME_CANDIDATES = ['video/webm;codecs=h264', 'video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm']

export interface ActiveRecording {
  /** Stops all capture and returns the finished project from the main process. */
  stop(): Promise<Project>
}

class CameraRecorder {
  private readonly recorder: MediaRecorder
  private readonly done: Promise<Blob>

  constructor(private readonly stream: MediaStream) {
    const mimeType = MIME_CANDIDATES.find((m) => MediaRecorder.isTypeSupported(m)) ?? 'video/webm'
    this.recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 6_000_000 })
    const chunks: Blob[] = []
    this.recorder.ondataavailable = (e) => e.data.size > 0 && chunks.push(e.data)
    this.done = new Promise((resolve) => (this.recorder.onstop = () => resolve(new Blob(chunks, { type: mimeType }))))
    this.recorder.start(1000)
  }

  async stop(): Promise<ArrayBuffer> {
    this.recorder.stop()
    const blob = await this.done
    this.stream.getTracks().forEach((t) => t.stop())
    return blob.arrayBuffer()
  }
}

export async function startRecording(target: RecordingTarget, cameraDeviceId: string | null): Promise<ActiveRecording> {
  const cameraStream = cameraDeviceId
    ? await navigator.mediaDevices.getUserMedia({
        video: { deviceId: { exact: cameraDeviceId }, width: 1280, height: 720, frameRate: 30 }
      })
    : null

  try {
    await window.screencraft.startRecording(target)
  } catch (err) {
    cameraStream?.getTracks().forEach((t) => t.stop())
    throw err
  }
  const camera = cameraStream ? new CameraRecorder(cameraStream) : null

  return {
    async stop() {
      const cameraData = camera ? await camera.stop() : null
      return window.screencraft.finishRecording(cameraData)
    }
  }
}
