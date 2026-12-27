import assert from 'node:assert/strict'
import { once } from 'node:events'
import { setTimeout as pause } from 'node:timers/promises'
import WebSocket from 'ws'

const base = (process.argv[2] || 'http://127.0.0.1:3000').replace(/\/$/, '')
const url = base.replace(/^http/, 'ws') + '/ws?matchId=demo&since='
const sockets = []
const packets = []
const elapsed = []
const errors = []
const count = 50
const samples = 5
const now = () => performance.timeOrigin + performance.now()
const timeout = now() + 80000
async function calibrate() {
  const probes = []
  for (let i = 0; i < 6; i++) {
    const sent = now()
    const { now: server } = await (await fetch(base + '/api/time')).json()
    const received = now()
    probes.push({ offset: (sent + received) / 2 - server, uncertainty: (received - sent) / 2 + 1 })
  }
  return probes.sort((a, b) => a.uncertainty - b.uncertainty)[0]
}
const check = async (predicate) => {
  while (!predicate()) {
    assert.ok(now() < timeout, 'Timed out waiting for deliveries')
    if (errors.length) throw errors[0]
    await pause(25)
  }
}
async function range(since, through) {
  const r = await fetch(base + '/api/matches/demo/balls?since=' + since + '&through=' + through)
  assert.ok(r.ok)
  return (await r.json()).balls
}
async function client(since) {
  const ws = new WebSocket(url + since, { handshakeTimeout: 15000 })
  const rows = []
  sockets.push(ws)
  packets.push(rows)
  ws.on('error', (e) => errors.push(e))
  ws.on('message', (data) => {
    const receivedAt = now()
    const item = JSON.parse(data)
    if (item.type !== 'ball') return
    if (item.seq !== since + rows.length + 1)
      errors.push(Error('Skipped or duplicate sequence ' + item.seq))
    rows.push({ seq: item.seq, timestamp: item.timestamp, receivedAt })
  })
  await once(ws, 'open')
  return { ws, rows }
}

try {
  const resp = await fetch(base + '/api/matches')
  assert.ok(resp.ok, 'Match list should be reachable')
  const { seq } = (await resp.json()).matches.find((m) => m.id === 'demo')
  const clients = await Promise.all(Array.from({ length: count }, () => client(seq)))
  const before = await calibrate()
  const begin = Math.max(seq, ...packets.map((rows) => rows.at(-1)?.seq || 0)) + 1
  await check(() => packets.every((rows) => rows.at(-1)?.seq >= begin + samples - 1))
  const after = await calibrate()
  const offset = (before.offset + after.offset) / 2
  const error =
    Math.max(before.uncertainty, after.uncertainty) + Math.abs(before.offset - after.offset) / 2
  let spread = 0
  for (let i = begin; i < begin + samples; i++) {
    const arrivals = packets.map((rows) => rows.find((r) => r.seq === i))
    const times = arrivals.map((a) => a.receivedAt)
    spread = Math.max(spread, Math.max(...times) - Math.min(...times))
    for (const a of arrivals) elapsed.push(a.receivedAt - a.timestamp - offset)
  }
  const dropped = clients[0]
  dropped.ws.close()
  await once(dropped.ws, 'close')
  const last = dropped.rows.at(-1).seq
  await check(() => clients[1].rows.at(-1)?.seq >= last + 3)
  const reconnect = await client(last)
  await check(() => reconnect.rows.length >= 4)
  const missed = await range(last, last + 4)
  assert.deepEqual(
    missed.map((r) => r.seq),
    reconnect.rows.slice(0, 4).map((r) => r.seq),
  )
  assert.equal(errors.length, 0)
  elapsed.sort((a, b) => a - b)
  const p95 = elapsed[Math.ceil(elapsed.length * 0.95) - 1]
  const worst = elapsed.at(-1)
  console.log({
    base,
    clients: count,
    samples,
    deliveries: elapsed.length,
    firstSeq: begin,
    clockOffsetMs: Math.round(offset),
    uncertaintyMs: Math.ceil(error),
    p95Ms: Math.ceil(p95),
    worstMs: Math.ceil(worst),
    upperBoundMs: Math.ceil(worst + error),
    maxSpreadMs: Math.ceil(spread),
    replay: '3 missed + live, ordered',
  })
  assert.equal(elapsed.length, count * samples)
  assert.ok(spread < 1000, 'Fan-out exceeded 1 second')
  assert.ok(
    elapsed[0] >= -error && worst + error < 1000,
    'Latency including clock uncertainty exceeds budget',
  )
} finally {
  for (const ws of sockets) ws.terminate()
}
