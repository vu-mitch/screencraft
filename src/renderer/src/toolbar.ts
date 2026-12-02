import { formatDuration } from './format'
import './toolbar.css'

const startedAt = performance.now()
const timer = document.getElementById('timer')!

setInterval(() => {
  timer.textContent = formatDuration((performance.now() - startedAt) / 1000)
}, 250)

document.getElementById('stop')!.addEventListener('click', () => window.screencraft.requestStop())
