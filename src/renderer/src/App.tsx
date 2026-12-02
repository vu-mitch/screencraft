import { useCallback, useState } from 'react'
import type { Project } from '../../shared/types'
import { Editor } from './editor/Editor'
import { Recorder } from './recorder/Recorder'

export function App(): React.JSX.Element {
  const [project, setProject] = useState<Project | null>(null)
  const close = useCallback(() => setProject(null), [])

  return project ? <Editor key={project.dir} initial={project} onClose={close} /> : <Recorder onOpen={setProject} />
}
