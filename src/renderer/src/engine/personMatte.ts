import { FilesetResolver, ImageSegmenter } from '@mediapipe/tasks-vision'

/** Working width for segmentation and edge refinement; the result is applied at full camera resolution. */
const SEGMENT_WIDTH = 640
/** Weight of the previous frame's mask; damps edge flicker without visible lag. */
const TEMPORAL_BLEND = 0.35
/** Frames further apart than this (seeks) start a fresh temporal history. */
const MAX_FRAME_GAP = 0.1

/** Tunables of the edge refinement, in working-resolution pixels and 0..1 intensities. */
const MATTE = {
  /** Steepens the soft segmentation confidence before it is snapped to image edges. */
  preLow: 0.4,
  preHigh: 0.8,
  guideRadius: 5,
  guideEps: 0.0003,
  /** Final alpha ramp; a raised lower bound chokes the rim so no background halo survives. */
  alphaLow: 0.4,
  alphaHigh: 0.9,
  colorRadius: 6
}

export type MatteModel = 'general' | 'multiclass'

const MODEL_FILES: Record<MatteModel, string> = {
  general: 'selfie_segmenter.tflite',
  multiclass: 'selfie_multiclass_256x256.tflite'
}

const MAX_RADIUS = 16

const VERTEX = `#version 300 es
in vec2 pos;
out vec2 uv;
void main() { uv = pos * 0.5 + 0.5; gl_Position = vec4(pos, 0.0, 1.0); }`

const HEADER = `#version 300 es
precision highp float;
in vec2 uv;
out vec4 o;
`

/**
 * Color guided filter inputs, split over four textures: (I, p), (I * p), and the six
 * distinct entries of I * I^T, where I is the RGB guide and p the steepened mask.
 */
const STATS = `${HEADER}
uniform sampler2D cam;
uniform sampler2D mask;
uniform vec2 pre;
uniform int part;
void main() {
  vec3 c = texture(cam, uv).rgb;
  float p = smoothstep(pre.x, pre.y, texture(mask, uv).r);
  if (part == 0) o = vec4(c, p);
  else if (part == 1) o = vec4(c * p, 0.0);
  else if (part == 2) o = vec4(c.r * c.r, c.r * c.g, c.r * c.b, c.g * c.g);
  else o = vec4(c.g * c.b, c.b * c.b, 0.0, 0.0);
}`

const BOX = `${HEADER}
uniform sampler2D src;
uniform vec2 dir;
uniform int radius;
void main() {
  vec4 sum = vec4(0.0);
  for (int i = -${MAX_RADIUS}; i <= ${MAX_RADIUS}; i++) {
    if (abs(i) > radius) continue;
    sum += texture(src, uv + dir * float(i));
  }
  o = sum / float(2 * radius + 1);
}`

const COEFFICIENTS = `${HEADER}
uniform sampler2D s0;
uniform sampler2D s1;
uniform sampler2D s2;
uniform sampler2D s3;
uniform float eps;
void main() {
  vec4 m0 = texture(s0, uv);
  vec4 m2 = texture(s2, uv);
  vec4 m3 = texture(s3, uv);
  vec3 mI = m0.rgb;
  vec3 cov = texture(s1, uv).rgb - mI * m0.a;
  float rg = m2.g - mI.r * mI.g;
  float rb = m2.b - mI.r * mI.b;
  float gb = m3.r - mI.g * mI.b;
  mat3 sigma = mat3(
    m2.r - mI.r * mI.r + eps, rg, rb,
    rg, m2.a - mI.g * mI.g + eps, gb,
    rb, gb, m3.g - mI.b * mI.b + eps);
  vec3 a = inverse(sigma) * cov;
  o = vec4(a, m0.a - dot(a, mI));
}`

/** Colors of confidently-foreground pixels, weighted so the rim can borrow them. */
const FOREGROUND = `${HEADER}
uniform sampler2D cam;
uniform sampler2D coef;
void main() {
  vec3 c = texture(cam, uv).rgb;
  vec4 ab = texture(coef, uv);
  float alpha = clamp(dot(ab.rgb, c) + ab.a, 0.0, 1.0);
  float w = alpha * alpha * alpha * alpha;
  o = vec4(c * w, w);
}`

const COMPOSITE = `${HEADER}
uniform sampler2D cam;
uniform sampler2D coef;
uniform sampler2D fg;
uniform vec2 ramp;
void main() {
  vec3 c = texture(cam, uv).rgb;
  vec4 ab = texture(coef, uv);
  float alpha = smoothstep(ramp.x, ramp.y, dot(ab.rgb, c) + ab.a);
  vec4 f = texture(fg, uv);
  vec3 pure = f.a > 1e-4 ? f.rgb / f.a : c;
  vec3 color = mix(pure, c, alpha * alpha);
  o = vec4(color * alpha, alpha);
}`

type Program = { program: WebGLProgram; uniforms: Map<string, WebGLUniformLocation | null> }
type Target = { texture: WebGLTexture; framebuffer: WebGLFramebuffer }
type Uniform = number | { int: number } | [number, number] | { texture: WebGLTexture }
type TargetName = 's0' | 's1' | 's2' | 's3' | 'm0' | 'm1' | 'm2' | 'm3' | 'tmp' | 'coef' | 'coefMean' | 'fgWeighted' | 'fg'
const TARGET_NAMES: TargetName[] = ['s0', 's1', 's2', 's3', 'm0', 'm1', 'm2', 'm3', 'tmp', 'coef', 'coefMean', 'fgWeighted', 'fg']
const STAT_PARTS = [
  ['s0', 'm0'],
  ['s1', 'm1'],
  ['s2', 'm2'],
  ['s3', 'm3']
] as const

class Pipeline {
  readonly canvas = new OffscreenCanvas(1, 1)
  private readonly gl: WebGL2RenderingContext
  private readonly programs: Record<'stats' | 'box' | 'coefficients' | 'foreground' | 'composite', Program>
  private readonly camTex: WebGLTexture
  private readonly maskTex: WebGLTexture
  private targets: Record<TargetName, Target> | null = null
  private lowW = 0
  private lowH = 0

  constructor() {
    const gl = this.canvas.getContext('webgl2', {
      premultipliedAlpha: true,
      preserveDrawingBuffer: true,
      antialias: false,
      depth: false
    })
    if (!gl) throw new Error('WebGL2 ist nicht verfügbar')
    if (!gl.getExtension('EXT_color_buffer_float') || !gl.getExtension('OES_texture_float_linear')) {
      throw new Error('Die Grafikkarte unterstützt keine Float-Texturen')
    }
    this.gl = gl
    this.programs = {
      stats: this.compile(STATS),
      box: this.compile(BOX),
      coefficients: this.compile(COEFFICIENTS),
      foreground: this.compile(FOREGROUND),
      composite: this.compile(COMPOSITE)
    }
    const quad = gl.createBuffer()
    gl.bindBuffer(gl.ARRAY_BUFFER, quad)
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW)
    gl.enableVertexAttribArray(0)
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0)
    this.camTex = this.texture()
    this.maskTex = this.texture()
  }

  resize(width: number, height: number, lowW: number, lowH: number): void {
    if (this.canvas.width !== width || this.canvas.height !== height) {
      this.canvas.width = width
      this.canvas.height = height
    }
    if (this.targets && this.lowW === lowW && this.lowH === lowH) return
    const gl = this.gl
    if (this.targets) {
      for (const t of Object.values(this.targets)) {
        gl.deleteTexture(t.texture)
        gl.deleteFramebuffer(t.framebuffer)
      }
    }
    this.lowW = lowW
    this.lowH = lowH
    const make = (): Target => {
      const texture = this.texture()
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, lowW, lowH, 0, gl.RGBA, gl.FLOAT, null)
      const framebuffer = gl.createFramebuffer()!
      gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer)
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0)
      return { texture, framebuffer }
    }
    this.targets = Object.fromEntries(TARGET_NAMES.map((name) => [name, make()])) as Record<TargetName, Target>
  }

  run(camera: CanvasImageSource, mask: Uint8Array): void {
    const gl = this.gl
    const t = this.targets!
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true)
    gl.bindTexture(gl.TEXTURE_2D, this.camTex)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, camera as TexImageSource)
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false)
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1)
    gl.bindTexture(gl.TEXTURE_2D, this.maskTex)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, this.lowW, this.lowH, 0, gl.RED, gl.UNSIGNED_BYTE, mask)

    const cam = { texture: this.camTex }
    STAT_PARTS.forEach(([raw, mean], part) => {
      this.pass('stats', t[raw], {
        cam,
        mask: { texture: this.maskTex },
        pre: [MATTE.preLow, MATTE.preHigh],
        part: { int: part }
      })
      this.blur(t[raw], t[mean], MATTE.guideRadius)
    })
    this.pass('coefficients', t.coef, {
      s0: { texture: t.m0.texture },
      s1: { texture: t.m1.texture },
      s2: { texture: t.m2.texture },
      s3: { texture: t.m3.texture },
      eps: MATTE.guideEps
    })
    this.blur(t.coef, t.coefMean, MATTE.guideRadius)
    const coef = { texture: t.coefMean.texture }
    this.pass('foreground', t.fgWeighted, { cam, coef })
    this.blur(t.fgWeighted, t.fg, MATTE.colorRadius)
    this.pass('composite', null, {
      cam,
      coef,
      fg: { texture: t.fg.texture },
      ramp: [MATTE.alphaLow, MATTE.alphaHigh]
    })
  }

  dispose(): void {
    this.gl.getExtension('WEBGL_lose_context')?.loseContext()
  }

  private blur(src: Target, dst: Target, radius: number): void {
    const tmp = this.targets!.tmp
    this.pass('box', tmp, { src: { texture: src.texture }, dir: [1 / this.lowW, 0], radius: { int: radius } })
    this.pass('box', dst, { src: { texture: tmp.texture }, dir: [0, 1 / this.lowH], radius: { int: radius } })
  }

  private pass(name: keyof Pipeline['programs'], target: Target | null, uniforms: Record<string, Uniform>): void {
    const gl = this.gl
    const { program, uniforms: locations } = this.programs[name]
    gl.useProgram(program)
    gl.bindFramebuffer(gl.FRAMEBUFFER, target?.framebuffer ?? null)
    if (target) gl.viewport(0, 0, this.lowW, this.lowH)
    else gl.viewport(0, 0, this.canvas.width, this.canvas.height)
    let unit = 0
    for (const [key, value] of Object.entries(uniforms)) {
      if (!locations.has(key)) locations.set(key, gl.getUniformLocation(program, key))
      const loc = locations.get(key)!
      if (typeof value === 'number') {
        gl.uniform1f(loc, value)
      } else if (Array.isArray(value)) {
        gl.uniform2f(loc, value[0], value[1])
      } else if ('int' in value) {
        gl.uniform1i(loc, value.int)
      } else {
        gl.activeTexture(gl.TEXTURE0 + unit)
        gl.bindTexture(gl.TEXTURE_2D, value.texture)
        gl.uniform1i(loc, unit++)
      }
    }
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
  }

  private texture(): WebGLTexture {
    const gl = this.gl
    const texture = gl.createTexture()!
    gl.bindTexture(gl.TEXTURE_2D, texture)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    return texture
  }

  private compile(fragment: string): Program {
    const gl = this.gl
    const program = gl.createProgram()!
    for (const [type, source] of [
      [gl.VERTEX_SHADER, VERTEX],
      [gl.FRAGMENT_SHADER, fragment]
    ] as const) {
      const shader = gl.createShader(type)!
      gl.shaderSource(shader, source)
      gl.compileShader(shader)
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader) ?? 'Shader-Fehler')
      gl.attachShader(program, shader)
    }
    gl.bindAttribLocation(program, 0, 'pos')
    gl.linkProgram(program)
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program) ?? 'Link-Fehler')
    return { program, uniforms: new Map() }
  }
}

/**
 * Cuts the presenter out of webcam frames. The coarse segmentation mask is snapped to real
 * image edges with a guided filter on the GPU, the rim is choked slightly, and background
 * color spill in semi-transparent pixels is replaced by the person's own colors.
 */
export class PersonMatte {
  private readonly input = new OffscreenCanvas(1, 1)
  private readonly pipeline = new Pipeline()
  private smoothed: Float32Array | null = null
  private mask: Uint8Array | null = null
  private lastKey = Number.NaN

  private constructor(
    private readonly segmenter: ImageSegmenter,
    private readonly model: MatteModel
  ) {}

  static async create(model: MatteModel = 'multiclass'): Promise<PersonMatte> {
    const base = new URL('./mediapipe/', document.baseURI).href
    const fileset = await FilesetResolver.forVisionTasks(`${base}wasm`)
    let lastError: unknown
    for (const delegate of ['GPU', 'CPU'] as const) {
      try {
        const segmenter = await ImageSegmenter.createFromOptions(fileset, {
          baseOptions: { modelAssetPath: `${base}${MODEL_FILES[model]}`, delegate },
          runningMode: 'IMAGE',
          outputConfidenceMasks: true,
          outputCategoryMask: false
        })
        return new PersonMatte(segmenter, model)
      } catch (err) {
        lastError = err
      }
    }
    throw lastError
  }

  /**
   * Returns the frame with a transparent background (premultiplied). `key` is the frame
   * timestamp in seconds; repeated keys reuse the previous result and consecutive keys
   * enable temporal smoothing.
   */
  process(camera: CanvasImageSource, width: number, height: number, key: number): OffscreenCanvas {
    const out = this.pipeline.canvas
    if (key === this.lastKey && out.width === width && out.height === height) return out
    const continuous = key > this.lastKey && key - this.lastKey < MAX_FRAME_GAP
    this.lastKey = key

    const sw = SEGMENT_WIDTH
    const sh = Math.round((SEGMENT_WIDTH * height) / width)
    if (this.input.width !== sw || this.input.height !== sh || !this.smoothed || !this.mask) {
      this.input.width = sw
      this.input.height = sh
      this.smoothed = new Float32Array(sw * sh)
      this.mask = new Uint8Array(sw * sh)
      this.lastKey = Number.NaN
    }
    this.input.getContext('2d')!.drawImage(camera, 0, 0, sw, sh)
    this.segment(continuous)
    this.pipeline.resize(width, height, sw, sh)
    this.pipeline.run(camera, this.mask)
    return out
  }

  close(): void {
    this.segmenter.close()
    this.pipeline.dispose()
  }

  private segment(continuous: boolean): void {
    const smoothed = this.smoothed!
    const mask = this.mask!
    const sw = this.input.width
    const sh = this.input.height
    const result = this.segmenter.segment(this.input)
    // The multiclass model's first mask is background; the general model only outputs person.
    const raw = result.confidenceMasks?.[0]?.getAsFloat32Array()
    const invert = this.model === 'multiclass'
    // Masks come out top-down; the GPU pipeline uploads bottom-up, so rows are flipped here.
    for (let y = 0; y < sh; y++) {
      const src = y * sw
      const dst = (sh - 1 - y) * sw
      for (let x = 0; x < sw; x++) {
        const v = raw ? raw[src + x] : 0
        const p = invert ? 1 - v : v
        const s = continuous ? p * (1 - TEMPORAL_BLEND) + smoothed[dst + x] * TEMPORAL_BLEND : p
        smoothed[dst + x] = s
        mask[dst + x] = s * 255
      }
    }
    result.close()
  }
}
