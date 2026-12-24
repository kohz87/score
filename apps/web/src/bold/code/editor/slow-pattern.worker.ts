import { runPattern } from './run-pattern.ts'
import type { Trial } from './slow-pattern.ts'

self.onmessage = ({ data }: MessageEvent<Trial>) => {
  runPattern(data)
  self.postMessage(null)
}
