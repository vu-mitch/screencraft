export function formatDuration(seconds: number, withTenths = false): string {
  const m = Math.floor(seconds / 60)
  const s = Math.floor(seconds % 60)
  const base = `${m}:${s.toString().padStart(2, '0')}`
  return withTenths ? `${base}.${Math.floor((seconds % 1) * 10)}` : base
}
