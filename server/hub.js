import { WebSocketServer, WebSocket } from 'ws'
import { setTimeout as pause } from 'node:timers/promises'
import { Redis } from 'ioredis'

const channel = 'krikbuzz:demo'

export function parseCursor(value, fallback = 0) {
  if (value == null) return fallback
  return /^\d+$/.test(value) && Number.isSafeInteger(Number(value)) ? Number(value) : -1
}

export function hub(server, { head, page, redisUrl, edge = false }) {
  const sockets = new WebSocketServer({ noServer: true, maxPayload: 2048, perMessageDeflate: false })
  const redis = redisUrl
    ? new Redis(redisUrl, { enableOfflineQueue: false, maxRetriesPerRequest: 1 })
    : null
  function broadcast(message) {
    const body = JSON.stringify(message)
    for (const ws of sockets.clients) {
      if (ws.readyState !== WebSocket.OPEN) continue
      if (message.type === 'state' && !ws.view) continue
      if (ws.pending) {
        if (ws.pending.length > 2000) ws.terminate()
        else ws.pending.push({ message, body })
      } else send(ws, message, body)
    }
    if (redis && !edge && redis.status === 'ready') redis.publish(channel, body).catch(() => {})
  }
  function send(ws, message, body) {
    if (message.type === 'ball') {
      if (message.seq <= ws.cursor) return
      if (message.seq !== ws.cursor + 1) return ws.close(1013, 'Resume from your last sequence')
      ws.cursor = message.seq
    }
    if (ws.bufferedAmount > 2 ** 20) return ws.terminate()
    ws.send(body)
  }
  let signalReady
  const ready = redis
    ? new Promise((resolve) => {
        signalReady = resolve
      })
    : Promise.resolve()
  let subscribed = false
  if (redis) {
    redis.on('error', () => console.warn('Redis connection unavailable'))
    if (edge) {
      redis.on('ready', () =>
        redis
          .subscribe(channel)
          .then(() => {
            subscribed = true
            signalReady()
          })
          .catch(() => redis.disconnect(true)),
      )
      redis.on('message', (_, value) => broadcast(JSON.parse(value)))
      redis.on('close', () => {
        subscribed = false
        for (const ws of sockets.clients) ws.terminate()
      })
    } else redis.on('ready', signalReady)
  }

  server.on('upgrade', (req, socket, buffer) => {
    if (!URL.canParse(req.url, 'http://localhost')) return socket.destroy()
    const url = new URL(req.url, 'http://localhost')
    const since = parseCursor(url.searchParams.get('since'), null)
    if (
      url.pathname !== '/ws' ||
      url.searchParams.get('matchId') !== 'demo' ||
      since === -1 ||
      (edge && !subscribed)
    ) {
      return socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n')
    }
    sockets.handleUpgrade(req, socket, buffer, (ws) => {
      ws.pending = []
      ws.view = url.searchParams.has('view')
      ws.alive = true
      ws.on('error', () => ws.terminate())
      ws.on('pong', () => {
        ws.alive = true
      })
      replay(ws, since).catch(() => ws.terminate())
    })
  })

  async function replay(ws, since) {
    const cutoff = await head()
    ws.cursor = since ?? cutoff
    if (ws.cursor > cutoff) return ws.close(1008, 'Sequence ahead of match')
    while (ws.cursor < cutoff && ws.readyState === WebSocket.OPEN) {
      if (ws.bufferedAmount > 256 * 1024) {
        await pause(20)
        continue
      }
      const rows = await page(ws.cursor, cutoff)
      if (!rows.length) throw Error('Missing replay page')
      for (const ball of rows) send(ws, ball, JSON.stringify(ball))
      await new Promise((resolve) => setImmediate(resolve))
    }
    if (ws.readyState !== WebSocket.OPEN) return
    const queue = ws.pending
    ws.pending = null
    for (const item of queue) send(ws, item.message, item.body)
    if (ws.view) ws.send(JSON.stringify({ type: 'ready', seq: ws.cursor }))
  }
  const pulse = setInterval(() => {
    for (const ws of sockets.clients) {
      if (!ws.alive) ws.terminate()
      else {
        ws.alive = false
        ws.ping()
      }
    }
  }, 15000)
  function close() {
    clearInterval(pulse)
    for (const ws of sockets.clients) ws.terminate()
    sockets.close()
    redis?.disconnect()
  }
  return { broadcast, close, ready, count: () => sockets.clients.size }
}
