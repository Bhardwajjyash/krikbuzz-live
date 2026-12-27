import { Worker } from 'node:worker_threads'
import { resolve } from 'node:path'

export function language(dir) {
  if (!dir) return null
  const thread = new Worker(new URL('./inference.js', import.meta.url), {
    workerData: resolve(dir),
    execArgv: [],
    resourceLimits: { maxOldGenerationSizeMb: 96 },
  })
  let id = 0
  let ready = false
  const pending = new Map()
  thread.on('error', (error) => console.warn('Local model unavailable', error.message.slice(0, 200)))
  thread.on('exit', () => {
    ready = false
    for (const finish of pending.values()) finish(null)
  })
  thread.on('message', (message) => {
    if (message.ready) {
      ready = true
      console.log('Match language model ready')
    } else pending.get(message.id)?.(message.result)
  })
  return {
    ready: () => ready,
    close: () => thread.terminate(),
    run(prompt, options) {
      if (!ready || pending.size >= 6) return Promise.resolve(null)
      const current = ++id
      return new Promise((resolve) => {
        const finish = (result) => {
          clearTimeout(timer)
          pending.delete(current)
          resolve(result)
        }
        const timer = setTimeout(() => finish(null), 1500)
        pending.set(current, finish)
        thread.postMessage({ id: current, prompt, options })
      })
    },
  }
}
