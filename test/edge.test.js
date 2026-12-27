import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { setTimeout as pause } from 'node:timers/promises'
import WebSocket from 'ws'
import { createApp } from '../server/app.js'
import { createEdge } from '../server/edge.js'

test(
  'second hub replays SQLite history and receives the same live Redis sequence',
  {
    skip: !process.env.TEST_REDIS_URL,
    timeout: 15000,
  },
  async (t) => {
    const config = { DB_PATH: ':memory:', REDIS_URL: process.env.TEST_REDIS_URL }
    const primary = await createApp(config, { seed: false, auto: false })
    const url = await primary.listen()
    t.after(() => primary.close())
    await primary.ready
    primary.tick('4')
    primary.tick('W')
    const proxy = await createEdge({ ...config, PRIMARY_URL: url })
    const other = await proxy.listen()
    t.after(() => proxy.close())
    assert.equal((await (await fetch(other + '/api/health')).json()).status, 'ok')
    const connect = async (origin) => {
      const ws = new WebSocket(origin.replace(/^http/, 'ws') + '/ws?matchId=demo&since=1')
      const messages = []
      ws.on('message', (data) => messages.push(JSON.parse(data)))
      await once(ws, 'open')
      return messages
    }
    const [a, b] = await Promise.all([connect(url), connect(other)])
    primary.tick('1')
    primary.tick('6')
    for (let i = 0; i < 100 && b.length < 3; i++) await pause(20)
    assert.deepEqual(
      b.map((m) => m.seq),
      [2, 3, 4],
    )
    assert.deepEqual(a, b)
  },
)
