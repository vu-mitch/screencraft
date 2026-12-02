import { useCallback, useRef, useState } from 'react'
import type { Project } from '../../../shared/types'

/** Edits within this window are merged into one undo step (drags, slider scrubs). */
const MERGE_WINDOW_MS = 400
const MAX_HISTORY = 100

export interface ProjectHistory {
  project: Project
  update(fn: (p: Project) => Project): void
  undo(): void
  redo(): void
}

export function useProjectHistory(initial: Project): ProjectHistory {
  const [project, setProject] = useState(initial)
  const current = useRef(initial)
  const past = useRef<Project[]>([])
  const future = useRef<Project[]>([])
  const lastEdit = useRef(0)

  const apply = (next: Project): void => {
    current.current = next
    setProject(next)
  }

  const update = useCallback((fn: (p: Project) => Project) => {
    const prev = current.current
    const now = performance.now()
    if (now - lastEdit.current > MERGE_WINDOW_MS) {
      past.current = [...past.current.slice(-MAX_HISTORY), prev]
      future.current = []
    }
    lastEdit.current = now
    apply(fn(prev))
  }, [])

  const undo = useCallback(() => {
    const prev = past.current.pop()
    if (!prev) return
    future.current.push(current.current)
    lastEdit.current = 0
    apply(prev)
  }, [])

  const redo = useCallback(() => {
    const next = future.current.pop()
    if (!next) return
    past.current.push(current.current)
    lastEdit.current = 0
    apply(next)
  }, [])

  return { project, update, undo, redo }
}
