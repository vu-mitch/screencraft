import { useEffect, useRef } from 'react'
import { PersonMatte } from '../engine/personMatte'

interface Props {
  deviceId: string
  cutout: boolean
}

/** Live webcam preview; in cutout mode it shows the background-free result over a checkerboard. */
export function CameraPreview({ deviceId, cutout }: Props): React.JSX.Element {
  const videoRef = useRef<HTMLVideoElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    let stream: MediaStream | null = null
    let cancelled = false
    void navigator.mediaDevices.getUserMedia({ video: { deviceId: { exact: deviceId } } }).then((s) => {
      if (cancelled) return s.getTracks().forEach((t) => t.stop())
      stream = s
      if (videoRef.current) videoRef.current.srcObject = s
    })
    return () => {
      cancelled = true
      stream?.getTracks().forEach((t) => t.stop())
    }
  }, [deviceId])

  useEffect(() => {
    if (!cutout) return
    let matte: PersonMatte | null = null
    let frame = 0
    let cancelled = false
    const draw = (): void => {
      frame = requestAnimationFrame(draw)
      const video = videoRef.current
      const canvas = canvasRef.current
      if (!matte || !video || !canvas || video.readyState < 2) return
      const { videoWidth: w, videoHeight: h } = video
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w
        canvas.height = h
      }
      const ctx = canvas.getContext('2d')!
      ctx.clearRect(0, 0, w, h)
      ctx.drawImage(matte.process(video, w, h, video.currentTime), 0, 0)
    }
    void PersonMatte.create().then((m) => {
      if (cancelled) return m.close()
      matte = m
      draw()
    })
    return () => {
      cancelled = true
      cancelAnimationFrame(frame)
      matte?.close()
    }
  }, [cutout])

  return (
    <div className={`camera-preview-box ${cutout ? 'cutout' : ''}`}>
      <video ref={videoRef} autoPlay muted playsInline className={cutout ? 'hidden-video' : ''} />
      {cutout && <canvas ref={canvasRef} />}
    </div>
  )
}
