import test from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { setTimeout as pause } from 'node:timers/promises'
import webpush from 'web-push'
import { createApp } from '../server/app.js'

test('only supported push endpoints are accepted and wicket notifications carry the stored score', async t => {
  const app = await createApp({ DB_PATH: ':memory:' }, { seed: false, auto: false })
  t.after(() => app.close())
  const url = await app.listen()
  const requests = []
  t.mock.method(webpush, 'sendNotification', async (sub, body, options) => {
    const request = webpush.generateRequestDetails(sub, body, options)
    assert.equal(request.method, 'POST')
    requests.push(JSON.parse(body))
  })
  const post = async body => fetch(url + '/api/push', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
  })
  const sub = {
    endpoint: 'https://fcm.googleapis.com/fcm/send/test-only',
    keys: { p256dh: webpush.generateVAPIDKeys().publicKey, auth: randomBytes(16).toString('base64url') }
  }
  assert.equal((await post({ ...sub, endpoint: 'http://localhost' })).status, 400)
  assert.equal((await post(sub)).status, 204)
  app.tick('4')
  app.tick('W')
  await pause(90)
  assert.equal(requests.length, 1)
  assert.equal(requests[0].title, 'Wicket! 4/1')
  assert.equal((await post({ endpoint: sub.endpoint, remove: true })).status, 204)
  app.tick('W')
  await pause(60)
  assert.equal(requests.length, 1)
})
