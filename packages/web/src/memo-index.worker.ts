import { indexBody } from '@flomo/core'

// Only per-batch input and results, never a second long-lived plaintext corpus.
self.onmessage = ({ data }: MessageEvent<string[]>) => self.postMessage(data.map(indexBody))
