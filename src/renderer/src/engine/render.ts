import type { BackgroundStyle, CameraPosition, NormRect, Project } from '../../../shared/types'
import { sampleTrack, type Motion } from './motion'
import { contentRectAt } from './scenes'
import { viewportAt } from './zoom'

type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D

export const GRADIENTS: Record<string, [string, string, string]> = {
  sunset: ['#ff7e5f', '#feb47b', '#ff5e9c'],
  ocean: ['#2193b0', '#6dd5ed', '#4364f7'],
  violet: ['#7f00ff', '#e100ff', '#4a00e0'],
  mint: ['#00b09b', '#96c93d', '#43cea2'],
  midnight: ['#0f2027', '#203a43', '#2c5364'],
  peach: ['#ffecd2', '#fcb69f', '#ff9a9e'],
  aurora: ['#00c6ff', '#7b2ff7', '#f107a3'],
  graphite: ['#232526', '#414345', '#2b2d30']
}

export interface RenderSources {
  screen: CanvasImageSource
  camera: CanvasImageSource | null
  /** Camera frame with transparent background, same size as the camera; needed for the 'cutout' shape. */
  cameraMatte: CanvasImageSource | null
  cameraWidth: number
  cameraHeight: number
}

export interface Rect {
  x: number
  y: number
  w: number
  h: number
}

export interface FrameGeometry {
  /** Where the content sits inside the output frame, in output pixels. */
  rect: Rect
  /** Part of the recorded screen drawn into `rect`, normalized to the screen. */
  source: NormRect
  scale: number
}

function fitRect(project: Project, content: NormRect, width: number, height: number): Rect {
  const pad = project.settings.padding * height
  const availW = width - pad * 2
  const availH = height - pad * 2
  const aspect = (content.w * project.videoWidth) / (content.h * project.videoHeight)
  let w = availW
  let h = w / aspect
  if (h > availH) {
    h = availH
    w = h * aspect
  }
  return { x: (width - w) / 2, y: (height - h) / 2, w, h }
}

export function frameGeometry(t: number, project: Project, motion: Motion, width: number, height: number): FrameGeometry {
  const content = contentRectAt(t, project, motion.windowRects)
  const vp = viewportAt(t, project.zooms, motion, content)
  return {
    rect: fitRect(project, content, width, height),
    source: {
      x: content.x + vp.x * content.w,
      y: content.y + vp.y * content.h,
      w: vp.w * content.w,
      h: vp.h * content.h
    },
    scale: vp.scale
  }
}

function drawBackground(ctx: Ctx, bg: BackgroundStyle, width: number, height: number): void {
  if (bg.type === 'color') {
    ctx.fillStyle = bg.color
  } else {
    const [a, b, c] = GRADIENTS[bg.preset] ?? GRADIENTS.sunset
    const g = ctx.createLinearGradient(0, 0, width, height)
    g.addColorStop(0, a)
    g.addColorStop(0.5, b)
    g.addColorStop(1, c)
    ctx.fillStyle = g
  }
  ctx.fillRect(0, 0, width, height)
}

function drawCursor(ctx: Ctx, x: number, y: number, size: number): void {
  ctx.save()
  ctx.translate(x, y)
  ctx.scale(size / 20, size / 20)
  ctx.shadowColor = 'rgba(0,0,0,0.35)'
  ctx.shadowBlur = 4
  ctx.shadowOffsetY = 1.5
  ctx.beginPath()
  ctx.moveTo(0, 0)
  ctx.lineTo(0, 17)
  ctx.lineTo(4.4, 13.2)
  ctx.lineTo(7.4, 20)
  ctx.lineTo(10.4, 18.7)
  ctx.lineTo(7.5, 12.2)
  ctx.lineTo(13, 12.2)
  ctx.closePath()
  ctx.fillStyle = '#111'
  ctx.lineJoin = 'round'
  ctx.lineWidth = 2.4
  ctx.strokeStyle = '#fff'
  ctx.stroke()
  ctx.shadowColor = 'transparent'
  ctx.fill()
  ctx.restore()
}

function cameraRect(position: CameraPosition, size: number, width: number, height: number): Rect {
  const s = size * height
  const m = 0.035 * height
  const right = position.endsWith('right')
  const bottom = position.startsWith('bottom')
  return { x: right ? width - s - m : m, y: bottom ? height - s - m : m, w: s, h: s }
}

/** Draws the background-free presenter standing on the bottom edge of the frame. */
function drawCutout(ctx: Ctx, project: Project, sources: RenderSources, width: number, height: number): void {
  const cam = project.settings.camera
  if (!sources.cameraMatte) return
  const r = cameraRect(cam.position, cam.size, width, height)
  if (cam.position.startsWith('bottom')) r.y = height - r.h
  const k = height / 1080
  const side = Math.min(sources.cameraWidth, sources.cameraHeight)
  const sx = (sources.cameraWidth - side) / 2
  const sy = (sources.cameraHeight - side) / 2

  ctx.save()
  ctx.shadowColor = 'rgba(0,0,0,0.4)'
  ctx.shadowBlur = 36 * k
  ctx.shadowOffsetY = 10 * k
  // Mirror so the presenter looks natural.
  ctx.translate(r.x + r.w, r.y)
  ctx.scale(-1, 1)
  ctx.drawImage(sources.cameraMatte, sx, sy, side, side, 0, 0, r.w, r.h)
  ctx.restore()
}

function drawCamera(ctx: Ctx, project: Project, sources: RenderSources, width: number, height: number): void {
  const cam = project.settings.camera
  if (!sources.camera || !cam.enabled || !sources.cameraWidth) return
  if (cam.shape === 'cutout') {
    drawCutout(ctx, project, sources, width, height)
    return
  }
  const r = cameraRect(cam.position, cam.size, width, height)
  const radius = cam.shape === 'circle' ? r.w / 2 : r.w * 0.16
  const k = height / 1080

  ctx.save()
  ctx.shadowColor = 'rgba(0,0,0,0.45)'
  ctx.shadowBlur = 40 * k
  ctx.shadowOffsetY = 12 * k
  ctx.beginPath()
  ctx.roundRect(r.x, r.y, r.w, r.h, radius)
  ctx.fillStyle = '#000'
  ctx.fill()
  ctx.restore()

  ctx.save()
  ctx.beginPath()
  ctx.roundRect(r.x, r.y, r.w, r.h, radius)
  ctx.clip()
  const side = Math.min(sources.cameraWidth, sources.cameraHeight)
  const sx = (sources.cameraWidth - side) / 2
  const sy = (sources.cameraHeight - side) / 2
  // Mirror so the presenter looks natural.
  ctx.translate(r.x + r.w, r.y)
  ctx.scale(-1, 1)
  ctx.drawImage(sources.camera, sx, sy, side, side, 0, 0, r.w, r.h)
  ctx.restore()
}

/** Maps a normalized screen point into output pixels. */
function toOutput(p: { x: number; y: number }, g: FrameGeometry): { x: number; y: number } {
  return {
    x: g.rect.x + ((p.x - g.source.x) / g.source.w) * g.rect.w,
    y: g.rect.y + ((p.y - g.source.y) / g.source.h) * g.rect.h
  }
}

export function renderFrame(
  ctx: Ctx,
  width: number,
  height: number,
  t: number,
  project: Project,
  motion: Motion,
  sources: RenderSources
): void {
  const { settings } = project
  const k = height / 1080
  const geometry = frameGeometry(t, project, motion, width, height)
  const { rect, source } = geometry
  const radius = settings.radius * k

  drawBackground(ctx, settings.background, width, height)

  if (settings.shadow > 0) {
    ctx.save()
    ctx.shadowColor = `rgba(0,0,0,${settings.shadow * 0.7})`
    ctx.shadowBlur = 70 * k
    ctx.shadowOffsetY = 24 * k
    ctx.beginPath()
    ctx.roundRect(rect.x, rect.y, rect.w, rect.h, radius)
    ctx.fillStyle = '#000'
    ctx.fill()
    ctx.restore()
  }

  ctx.save()
  ctx.beginPath()
  ctx.roundRect(rect.x, rect.y, rect.w, rect.h, radius)
  ctx.clip()
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(
    sources.screen,
    source.x * project.videoWidth,
    source.y * project.videoHeight,
    source.w * project.videoWidth,
    source.h * project.videoHeight,
    rect.x,
    rect.y,
    rect.w,
    rect.h
  )

  // Grows with zoom and window crops, but less than the content so it stays a pointer.
  const magnification = 1 / Math.sqrt(source.w * source.h)
  const zoomBoost = 1 + (magnification - 1) * 0.5
  if (settings.cursor.clickEffect) {
    for (const click of project.input.clicks) {
      const age = t - click.t
      if (age < 0 || age > 0.5) continue
      const p = toOutput(click, geometry)
      const f = age / 0.5
      ctx.beginPath()
      ctx.arc(p.x, p.y, (8 + 30 * f) * k * zoomBoost, 0, Math.PI * 2)
      ctx.fillStyle = `rgba(255,255,255,${0.45 * (1 - f)})`
      ctx.fill()
      ctx.lineWidth = 2 * k
      ctx.strokeStyle = `rgba(255,255,255,${0.9 * (1 - f)})`
      ctx.stroke()
    }
  }

  if (settings.cursor.mode === 'custom' && motion.hasCursor) {
    const p = toOutput(sampleTrack(motion.cursor, t), geometry)
    const recentClick = project.input.clicks.find((c) => t - c.t >= 0 && t - c.t < 0.15)
    const press = recentClick ? 0.85 : 1
    drawCursor(ctx, p.x, p.y, 20 * settings.cursor.size * k * zoomBoost * press)
  }
  ctx.restore()

  drawCamera(ctx, project, sources, width, height)
}
