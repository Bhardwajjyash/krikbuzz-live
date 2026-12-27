import { randomBytes, createHash, scrypt, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'

const derive = promisify(scrypt)
const digest = (token) => createHash('sha256').update(token).digest('hex')
const random = () => randomBytes(32).toString('base64url')
const validEmail = (email) => email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
export const clean = (value) => (typeof value === 'string' ? value.trim() : '')

export function fail(status, message) {
  throw Object.assign(new Error(message), { status, expose: true })
}

async function hash(password, salt = random()) {
  const value = await derive(password, salt, 64, { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 })
  return salt + '.' + value.toString('hex')
}

export function throttle(max, duration) {
  const log = new Map()
  return (req, res, next) => {
    const now = Date.now()
    const key = req.user?.id ?? req.ip
    if (log.size > 1000) for (const [k, hit] of log) if (hit.until <= now) log.delete(k)
    const hit = log.get(key)
    if (!hit || hit.until <= now) log.set(key, { count: 1, until: now + duration })
    else if (++hit.count > max)
      return res.status(429).json({ error: 'Slow down and try again shortly.' })
    next()
  }
}

export async function auth(app, { query }, config) {
  const email = clean(config.ADMIN_EMAIL).toLowerCase()
  const password = config.ADMIN_PASSWORD
  if (email || password) {
    if (!validEmail(email) || !password || password.length < 16 || password.length > 128)
      throw Error('Invalid admin settings')
    query(`INSERT INTO users(email,name,password,role) VALUES (?,'Match admin',?,'admin')
      ON CONFLICT(email) DO UPDATE SET password=excluded.password WHERE role='admin'`).run(
      email,
      await hash(password),
    )
    if (query('SELECT role FROM users WHERE email=?').get(email).role !== 'admin')
      throw Error('Choose an unused admin email')
  }
  function identify(req, res, next) {
    const token = /^Bearer ([\w-]+)$/i.exec(req.get('authorization') || '')?.[1]
    if (token) {
      req.token = digest(token)
      req.user = query(`SELECT u.id,u.name,u.email,u.role FROM users u JOIN sessions s ON u.id=s.userId
        WHERE s.digest=? AND s.expires>?`).get(req.token, Date.now())
    }
    if (!req.user) fail(401, 'Sign in to continue.')
    next()
  }
  const limit = throttle(35, 60000)
  for (const action of ['signup', 'login']) {
    app.post('/api/auth/' + action, limit, async (req, res) => {
      const email = clean(req.body?.email).toLowerCase()
      const password = req.body?.password
      const name = clean(req.body?.name)
      if (
        !validEmail(email) ||
        typeof password !== 'string' ||
        password.length < 8 ||
        password.length > 128
      )
        fail(400, 'Enter a valid email and a password of 8–128 characters.')
      if (action === 'signup') {
        if (!name || name.length > 36 || /[\p{Cc}\p{Cf}<>]/u.test(name))
          fail(400, 'Choose a display name of 1–36 characters.')
        const result = query('INSERT OR IGNORE INTO users(email,name,password) VALUES (?,?,?)').run(
          email,
          name,
          await hash(password),
        )
        if (!result.changes) fail(409, 'This email is already registered. Try signing in.')
      }
      const account = query('SELECT * FROM users WHERE email=?').get(email)
      if (action === 'login') {
        const attempt = await hash(password, account?.password.split('.')[0])
        if (!account || !timingSafeEqual(Buffer.from(attempt), Buffer.from(account.password)))
          fail(401, 'Email or password is incorrect.')
      }
      const { id, role } = account
      const token = random()
      query('DELETE FROM sessions WHERE expires<=?').run(Date.now())
      query('INSERT INTO sessions VALUES (?,?,?)').run(digest(token), id, Date.now() + 7 * 86400000)
      res.json({ token, user: { id, name: account.name, email, role } })
    })
  }
  app.post('/api/auth/logout', identify, (req, res) => {
    query('DELETE FROM sessions WHERE digest=?').run(req.token)
    res.sendStatus(204)
  })
  return identify
}
