import koffi from 'koffi'

const user32 = koffi.load('user32.dll')
const dwmapi = koffi.load('dwmapi.dll')

const RECT = koffi.struct('RECT', { left: 'long', top: 'long', right: 'long', bottom: 'long' })

const GetForegroundWindow = user32.func('intptr_t __stdcall GetForegroundWindow()')
const GetAncestor = user32.func('intptr_t __stdcall GetAncestor(intptr_t hwnd, uint32_t flags)')
const IsWindow = user32.func('int __stdcall IsWindow(intptr_t hwnd)')
const IsIconic = user32.func('int __stdcall IsIconic(intptr_t hwnd)')
const ShowWindow = user32.func('int __stdcall ShowWindow(intptr_t hwnd, int cmd)')
const SetForegroundWindow = user32.func('int __stdcall SetForegroundWindow(intptr_t hwnd)')
const DwmGetWindowAttribute = dwmapi.func(
  'int __stdcall DwmGetWindowAttribute(intptr_t hwnd, uint32_t attr, _Out_ RECT *rect, uint32_t size)'
)

const GA_ROOTOWNER = 3
const SW_RESTORE = 9
const DWMWA_EXTENDED_FRAME_BOUNDS = 9

/** Physical-pixel screen rectangle. */
export interface PhysicalRect {
  x: number
  y: number
  width: number
  height: number
}

/** Parses the HWND out of a desktopCapturer id like `window:123456:0`. */
export function hwndFromSourceId(sourceId: string): number {
  const hwnd = Number(sourceId.split(':')[1])
  if (!Number.isFinite(hwnd) || hwnd <= 0) throw new Error(`Keine Fenster-ID: ${sourceId}`)
  return hwnd
}

export function foregroundWindow(): number {
  const hwnd = Number(GetForegroundWindow())
  return hwnd ? Number(GetAncestor(hwnd, GA_ROOTOWNER)) || hwnd : 0
}

/** Visible window bounds without the invisible resize border, or null if minimized/closed. */
export function windowBounds(hwnd: number): PhysicalRect | null {
  if (!IsWindow(hwnd) || IsIconic(hwnd)) return null
  const r = { left: 0, top: 0, right: 0, bottom: 0 }
  if (DwmGetWindowAttribute(hwnd, DWMWA_EXTENDED_FRAME_BOUNDS, r, koffi.sizeof(RECT)) !== 0) return null
  return { x: r.left, y: r.top, width: r.right - r.left, height: r.bottom - r.top }
}

export function bringToFront(hwnd: number): void {
  if (IsIconic(hwnd)) ShowWindow(hwnd, SW_RESTORE)
  SetForegroundWindow(hwnd)
}
