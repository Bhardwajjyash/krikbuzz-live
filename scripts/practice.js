import { randomBytes } from 'node:crypto'
import { existsSync } from 'node:fs'
import { createApp } from '../server/app.js'

const generate = () => randomBytes(15).toString('base64url')
const admin = { email: 'admin@example.test', password: generate() }
const fan = { email: 'fan@example.test', name: 'Practice fan', password: generate() }
const app = await createApp({
  DB_PATH: ':memory:',
  ADMIN_EMAIL: admin.email,
  ADMIN_PASSWORD: admin.password,
  MODEL_DIR: existsSync('models/Xenova/flan-t5-small/onnx/encoder_model_quantized.onnx') ? 'models' : '',
})
const base = await app.listen(3100, '127.0.0.1')
const response = await fetch(base + '/api/auth/signup', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(fan),
})
if (!response.ok) throw Error('Could not start practice session')
console.log('Local practice match at ' + base)
console.table([fan, admin].map(({ email, password }) => ({ email, password })))
console.log('Both logins expire when this process stops.')
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => app.close())
