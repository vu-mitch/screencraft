import type { TrackedWindow } from '../../../shared/types'

const WINDOW_COLORS = ['#2f9e77', '#d9822b', '#3b82f6', '#c2410c', '#a855f7', '#0891b2']

export function windowColor(windows: TrackedWindow[], windowId: string | null): string {
  const i = windows.findIndex((w) => w.id === windowId)
  return i === -1 ? '#555a66' : WINDOW_COLORS[i % WINDOW_COLORS.length]
}

export function windowLabel(windows: TrackedWindow[], windowId: string | null): string {
  return windows.find((w) => w.id === windowId)?.name ?? 'Ganzer Bildschirm'
}
