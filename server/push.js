import webpush from 'web-push'
import { throttle, fail } from './auth.js'

const allowed =
  /^(fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|web\.push\.apple\.com|[a-z0-9-]+\.notify\.windows\.com)$/

export function alerts(app, store, config) {
  const keys = store.read('vapid') ?? webpush.generateVAPIDKeys()
  store.save('vapid', keys)
  const contact = config.VAPID_SUBJECT || 'https://github.com/Bhardwajjyash/krikbuzz-live'
  app.get('/api/push/key', (req, res) => res.json({ key: keys.publicKey }))
  app.post('/api/push', throttle(20, 60000), (req, res) => {
    const { endpoint, keys, remove } = req.body || {}
    if (typeof endpoint !== 'string' || !URL.canParse(endpoint)) fail(400, 'Invalid push endpoint.')
    const url = new URL(endpoint)
    if (
      !allowed.test(url.hostname) ||
      url.protocol !== 'https:' ||
      url.port ||
      url.username ||
      url.password
    )
      fail(400, 'Unsupported push service.')
    if (remove) store.query('DELETE FROM subscriptions WHERE endpoint=?').run(endpoint)
    else {
      const subscription = { endpoint, keys }
      try {
        webpush.generateRequestDetails(subscription, 'test')
      } catch {
        fail(400, 'Invalid notification keys.')
      }
      store
        .query('INSERT OR REPLACE INTO subscriptions VALUES (?,?)')
        .run(endpoint, JSON.stringify(subscription))
    }
    res.sendStatus(204)
  })
  return async (ball) => {
    const rows = store.query('SELECT * FROM subscriptions').all()
    const payload = JSON.stringify({
      title: `Wicket! ${ball.total}/${ball.wickets}`,
      body: ball.commentary,
      seq: ball.seq,
    })
    for (const row of rows) {
      try {
        await webpush.sendNotification(JSON.parse(row.data), payload, {
          TTL: 60,
          timeout: 5000,
          vapidDetails: { subject: contact, ...keys },
        })
      } catch (error) {
        if ([404, 410].includes(error.statusCode))
          store.query('DELETE FROM subscriptions WHERE endpoint=?').run(row.endpoint)
      }
    }
  }
}
