import { createServer } from 'node:http'
import { once } from 'node:events'
import express from 'express'
import helmet from 'helmet'
import { scorebook } from './store.js'
import { buckets, nextPick, play, sides, expand } from './cricket.js'
import { analyst, instantLine, abusive } from './analyst.js'
import { auth, clean, fail, throttle } from './auth.js'
import { hub, parseCursor } from './hub.js'
import { alerts } from './push.js'
import { assets } from './assets.js'

export async function createApp(config = process.env, options = {}) {
  const path = config.DB_PATH || (config.RAILWAY_VOLUME_MOUNT_PATH || 'data') + '/krikbuzz.sqlite'
  const store = scorebook(path)
  const { query } = store
  const ai = analyst(config)
  const app = express()
  const server = createServer(app)
  let state = store.load()
  let previous = store.read('previous')
  let closed = false
  let interval
  const tickMs = Math.min(2700, Math.max(1000, Number(config.BALL_MS) || 2400))
  const sockets = hub(server, { head: () => state.seq, page: store.balls, redisUrl: config.REDIS_URL })
  const { broadcast } = sockets
  if (config.RAILWAY_ENVIRONMENT_ID || config.TRUST_PROXY === '1') app.set('trust proxy', 1)
  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          'connect-src': ["'self'", 'ws:', 'wss:'],
          'upgrade-insecure-requests': null,
          'frame-ancestors': ["'none'"],
          'script-src': ["'self'"],
        },
      },
    }),
  )
  app.use('/api', (req, res, next) => {
    res.set('Cache-Control', 'no-store')
    next()
  })
  app.use(express.json({ limit: '8kb' }))
  app.get('/api/health', (req, res) => res.json({ status: 'ok' }))
  app.get('/api/time', (req, res) => res.json({ now: Date.now() }))
  app.use('/api/auth/signup', (req, res, next) => {
    if (abusive(clean(req.body?.name))) fail(422, 'Please choose another display name.')
    next()
  })
  const identify = await auth(app, store, config)
  const push = alerts(app, store, config)
  const match = '/api/matches/demo'

  function header() {
    const card = state.cards.at(-1)
    return {
      id: 'demo',
      title: 'India vs Australia',
      status: 'live',
      game: state.game,
      innings: state.innings,
      seq: state.seq,
      runs: card.runs,
      wickets: card.wickets,
      overs: card.overs,
      runRate: card.runRate,
      legalBalls: card.legalBalls,
      currentOver: card.overRuns.length,
      nextPrediction: nextPick(state),
      target: state.target,
    }
  }
  function snapshot() {
    return {
      ...header(),
      cards: state.cards,
      result: state.result,
      previous,
      ai: ai.status(),
      viewers: sockets.count(),
    }
  }
  async function enrich(ball, card) {
    if (closed) return
    const result = await ai.commentary(ball)
    if (closed) return
    if (result) {
      store.updateLine(ball.seq, result)
      broadcast({ type: 'commentary', seq: ball.seq, commentary: result, source: 'ai' })
    }
    if (ball.inningsEnded) {
      const summary = await ai.summary(card)
      if (closed) return
      store
        .query('INSERT OR REPLACE INTO summaries VALUES (?,?,?)')
        .run(ball.game, ball.innings, JSON.stringify(summary))
      if (state.game === ball.game) {
        state.cards[ball.innings - 1].summary = summary
        store.save('state', state)
      } else if (previous?.game === ball.game) {
        previous.summaries[ball.innings - 1] = summary
        store.save('previous', previous)
      }
      broadcast({ type: 'summary', game: ball.game, innings: ball.innings, summary })
    }
  }
  function tick(forced, timestamp, seed = false) {
    if (state.result) {
      previous = { game: state.game, result: state.result, summaries: state.cards.map((c) => c.summary) }
      store.save('previous', previous)
    }
    const next = play(state, forced, timestamp)
    const ball = expand(next.delivery)
    ball.commentary = instantLine(ball)
    ball.source = 'local'
    store.append(next.state, next.delivery, ball.commentary)
    state = next.state
    if (seed) return
    broadcast(ball)
    broadcast({ type: 'state', match: snapshot() })
    if (ball.overEnded) broadcast({ type: 'leaderboard', leaderboard: store.leaderboard() })
    setImmediate(() => {
      if (closed) return
      enrich(ball, next.state.cards[ball.innings - 1]).catch(() =>
        console.warn('Could not enrich delivery', ball.seq),
      )
      if (ball.wicket) push(ball).catch(() => console.warn('Notification delivery failed'))
    })
    return ball
  }
  if (!state.seq && options.seed !== false) {
    const start = '1401200100042160010W210141201002640100202011W1104102106140101200140101241'
    for (let i = 0; i < start.length; i++) tick(start[i], Date.now() - (start.length - i) * tickMs, true)
  }
  if (options.auto !== false) interval = setInterval(() => tick(), tickMs)

  app.get('/api/matches', (req, res) => res.json({ matches: [header()] }))
  app.get(match, (req, res) =>
    res.json({
      ...snapshot(),
      sides,
      balls: store.balls(Math.max(0, state.seq - 80), state.seq),
      leaderboard: store.leaderboard(),
      chat: store.recent(),
    }),
  )
  app.get(match + '/balls', async (req, res) => {
    let cursor = parseCursor(req.query.since)
    const through = Math.min(parseCursor(req.query.through, state.seq), state.seq)
    const limit = parseCursor(req.query.limit, Number.MAX_SAFE_INTEGER)
    if (cursor < 0 || through < 0 || limit < 1) fail(400, 'Invalid replay range.')
    const end = Math.min(through, cursor + limit)
    res.type('json').write('{"balls":[')
    let comma = ''
    while (cursor < end && !res.destroyed) {
      const rows = store.balls(cursor, end)
      if (!rows.length) break
      cursor = rows.at(-1).seq
      const ok = res.write(comma + JSON.stringify(rows).slice(1, -1))
      comma = ','
      if (!ok)
        await new Promise((resolve) => {
          function resume() {
            res.off('drain', resume)
            res.off('close', resume)
            resolve()
          }
          res.once('drain', resume).once('close', resume)
        })
      await new Promise((resolve) => setImmediate(resolve))
    }
    res.end(']}')
  })

  app.get(match + '/predictions', identify, (req, res) =>
    res.json({
      picks: query(
        'SELECT * FROM picks WHERE userId=? ORDER BY game DESC,innings DESC,over DESC LIMIT 12',
      ).all(req.user.id),
    }),
  )
  app.post(match + '/predictions', identify, (req, res) => {
    const { innings, over, bucket, game } = req.body ?? {}
    const expected = nextPick(state)
    if (!buckets.includes(bucket) || !Number.isInteger(innings) || !Number.isInteger(over))
      fail(400, 'Invalid prediction.')
    if (
      innings !== expected.innings ||
      over !== expected.over ||
      (game != null && game !== expected.game)
    )
      fail(409, 'That prediction window is closed. Pick the next over.')
    const result = query('INSERT OR IGNORE INTO picks VALUES (?,?,?,?,?,NULL)').run(
      req.user.id,
      expected.game,
      innings,
      over,
      bucket,
    )
    if (!result.changes) fail(409, 'You already picked this over.')
    const prediction = { ...expected, bucket, userId: req.user.id, points: null }
    broadcast({ type: 'leaderboard', leaderboard: store.leaderboard() })
    res.json({ prediction })
  })
  app.get(match + '/leaderboard', (req, res) => res.json({ leaderboard: store.leaderboard() }))
  app.get(match + '/summaries', (req, res) =>
    res.json({
      summaries: query('SELECT game,innings,data FROM summaries ORDER BY game DESC,innings DESC LIMIT 4')
        .all()
        .map(({ game, innings, data }) => ({ game, innings, ...JSON.parse(data) })),
    }),
  )
  app.get(match + '/chat', (req, res) => res.json({ messages: store.recent() }))
  const pending = new Map()
  app.post(match + '/chat', identify, throttle(30, 10000), async (req, res) => {
    const text = clean(req.body?.text)
    if (!text || text.length > 280 || /[\u0000-\u0008\u000b-\u001f]/.test(text))
      fail(400, 'Use 1 to 280 characters.')
    if (abusive(text)) fail(422, 'That message was blocked. Keep the conversation friendly.')
    const id = req.user.id
    const count = query('SELECT count(*) AS n FROM chat WHERE userId=? AND timestamp>?').get(
      id,
      Date.now() - 10000,
    ).n
    if (count + (pending.get(id) ?? 0) >= 5)
      fail(429, 'Five messages in ten seconds. Please wait a moment.')
    pending.set(id, (pending.get(id) ?? 0) + 1)
    try {
      if (!(await ai.allow(text))) fail(422, 'That message was blocked. Keep the conversation friendly.')
      const timestamp = Date.now()
      const row = query('INSERT INTO chat(userId,text,timestamp) VALUES (?,?,?)').run(
        id,
        text,
        timestamp,
      )
      const message = { id: row.lastInsertRowid, userId: id, name: req.user.name, text, timestamp }
      broadcast({ type: 'chat', message })
      res.json({ message })
    } finally {
      if (pending.get(id) === 1) pending.delete(id)
      else pending.set(id, pending.get(id) - 1)
    }
  })
  app.post(match + '/ask', throttle(25, 60000), async (req, res) => {
    const question = clean(req.body?.question)
    if (!question || question.length > 240) fail(400, 'Ask a question of up to 240 characters.')
    const seq = state.seq
    const answer = await ai.ask(state, question, store.balls(seq - 1, seq)[0])
    res.json({ ...answer, seq })
  })
  app.post(match + '/simulate', identify, (req, res) => {
    if (req.user.role !== 'admin') fail(403, 'Admin access required.')
    res.json({ ball: tick() })
  })
  assets(app)
  app.use(express.static('public'))
  app.use((req, res) => res.status(404).json({ error: 'Not found.' }))
  app.use((err, req, res, next) => {
    if (res.headersSent) return next(err)
    if (!err.status) console.error('Request failed', err.code || err.name)
    res
      .status(err.status || 500)
      .json({ error: err.type ? 'Invalid request body.' : err.expose ? err.message : 'Server error.' })
  })
  return {
    server,
    tick,
    store,
    snapshot,
    ready: sockets.ready,
    async listen(port = 0, host = '127.0.0.1') {
      server.listen(port, host)
      await once(server, 'listening')
      return 'http://' + host + ':' + server.address().port
    },
    async close() {
      closed = true
      clearInterval(interval)
      sockets.close()
      await ai.close()
      if (server.listening) {
        server.close()
        server.closeAllConnections()
        await once(server, 'close')
      }
      store.close()
    },
  }
}
