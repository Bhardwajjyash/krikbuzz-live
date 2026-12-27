import { createServer, request as httpRequest } from 'node:http'
import { request as httpsRequest } from 'node:https'
import { once } from 'node:events'
import { hub } from './hub.js'

export async function createEdge(config) {
  if (!config.REDIS_URL || !config.PRIMARY_URL)
    throw Error('Set PRIMARY_URL and REDIS_URL on the WebSocket edge')
  const upstream = new URL(config.PRIMARY_URL)
  const request = upstream.protocol === 'https:' ? httpsRequest : httpRequest
  const server = createServer((req, res) => {
    const headers = { ...req.headers, host: upstream.host }
    delete headers.connection
    delete headers.upgrade
    const forwarded = request(
      {
        hostname: upstream.hostname,
        port: upstream.port,
        protocol: upstream.protocol,
        path: req.url,
        method: req.method,
        headers,
      },
      (reply) => {
        res.writeHead(reply.statusCode, reply.headers)
        reply.pipe(res)
      },
    )
    forwarded.on('error', () => {
      if (!res.headersSent) res.writeHead(502, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ error: 'Match service unavailable.' }))
    })
    req.on('aborted', () => forwarded.destroy())
    req.pipe(forwarded)
  })
  async function get(path) {
    const res = await fetch(new URL(path, upstream), { signal: AbortSignal.timeout(8000) })
    if (!res.ok) throw Error('Replay unavailable')
    return res.json()
  }
  const sockets = hub(server, {
    edge: true,
    redisUrl: config.REDIS_URL,
    head: async () => (await get('/api/matches')).matches[0].seq,
    page: async (since, through) =>
      (await get(`/api/matches/demo/balls?since=${since}&through=${through}&limit=256`)).balls,
  })
  await sockets.ready
  return {
    server,
    async listen(port = 0, host = '127.0.0.1') {
      server.listen(port, host)
      await once(server, 'listening')
      return 'http://' + host + ':' + server.address().port
    },
    async close() {
      sockets.close()
      server.close()
      server.closeAllConnections()
      await once(server, 'close')
    },
  }
}
