import { FilesetResolver, ImageSegmenter } from '@mediapipe/tasks-vision'

/** Segmentation runs at reduced width; the soft mask is upscaled, which also feathers the edges. */
const SEGMENT_WIDTH = 640
const EDGE_LOW = 0.25
const EDGE_HIGH = 0.75

function smoothstep(x: number): number {
  const t = Math.min(Math.max((x - EDGE_LOW) / (EDGE_HIGH - EDGE_LOW), 0), 1)
  return t * t * (3 - 2 * t)
}

/** Cuts the person out of webcam frames so only the presenter is visible, without background. */
export class PersonMatte {
  private readonly input = new OffscreenCanvas(1, 1)
  private readonly mask = new OffscreenCanvas(1, 1)
  private readonly output = new OffscreenCanvas(1, 1)
  private lastKey = Number.NaN

  private constructor(private readonly segmenter: ImageSegmenter) {}

  static async create(): Promise<PersonMatte> {
    const base = new URL('./mediapipe/', document.baseURI).href
    const fileset = await FilesetResolver.forVisionTasks(`${base}wasm`)
    let lastError: unknown
    for (const delegate of ['GPU', 'CPU'] as const) {
      try {
        const segmenter = await ImageSegmenter.createFromOptions(fileset, {
          baseOptions: { modelAssetPath: `${base}selfie_segmenter.tflite`, delegate },
          runningMode: 'IMAGE',
          outputConfidenceMasks: true,
          outputCategoryMask: false
        })
        return new PersonMatte(segmenter)
      } catch (err) {
        lastError = err
      }
    }
    throw lastError
  }

  /**
   * Returns the frame with a transparent background. `key` identifies the frame (e.g. its
   * timestamp) so repeated calls for a paused video reuse the previous result.
   */
  process(camera: CanvasImageSource, width: number, height: number, key: number): OffscreenCanvas {
    if (key === this.lastKey && this.output.width === width) return this.output
    this.lastKey = key

    const sw = SEGMENT_WIDTH
    const sh = Math.round((SEGMENT_WIDTH * height) / width)
    if (this.input.width !== sw || this.input.height !== sh) {
      this.input.width = this.mask.width = sw
      this.input.height = this.mask.height = sh
    }
    this.input.getContext('2d')!.drawImage(camera, 0, 0, sw, sh)

    const result = this.segmenter.segment(this.input)
    const confidence = result.confidenceMasks?.[0]?.getAsFloat32Array()
    const alpha = new ImageData(sw, sh)
    if (confidence) {
      for (let i = 0; i < confidence.length; i++) alpha.data[i * 4 + 3] = smoothstep(confidence[i]) * 255
    }
    result.close()
    this.mask.getContext('2d')!.putImageData(alpha, 0, 0)

    if (this.output.width !== width || this.output.height !== height) {
      this.output.width = width
      this.output.height = height
    }
    const ctx = this.output.getContext('2d')!
    ctx.globalCompositeOperation = 'source-over'
    ctx.clearRect(0, 0, width, height)
    ctx.drawImage(camera, 0, 0, width, height)
    ctx.globalCompositeOperation = 'destination-in'
    ctx.filter = `blur(${(width / SEGMENT_WIDTH).toFixed(1)}px)`
    ctx.drawImage(this.mask, 0, 0, width, height)
    ctx.filter = 'none'
    ctx.globalCompositeOperation = 'source-over'
    return this.output
  }

  close(): void {
    this.segmenter.close()
  }
}
