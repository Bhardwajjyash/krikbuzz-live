import { DatabaseSync } from 'node:sqlite'
import { dirname } from 'node:path'
import { mkdirSync } from 'node:fs'
import { expand, opening, points } from './cricket.js'

export function scorebook(path) {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true })
  const db = new DatabaseSync(path)
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = NORMAL;
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY, email TEXT UNIQUE NOT NULL, name TEXT NOT NULL,
      password TEXT NOT NULL, role TEXT DEFAULT 'fan' CHECK(role IN ('admin','fan'))
    );
    CREATE TABLE IF NOT EXISTS sessions (
      digest TEXT PRIMARY KEY, userId INTEGER REFERENCES users, expires INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS lines (id INTEGER PRIMARY KEY, line TEXT UNIQUE NOT NULL);
    CREATE TABLE IF NOT EXISTS balls (
      seq INTEGER PRIMARY KEY, game INTEGER, innings INTEGER, over INTEGER, number INTEGER,
      batterId INTEGER, event TEXT, total INTEGER, wickets INTEGER, legalBalls INTEGER,
      overRuns INTEGER, ended INTEGER, timestamp INTEGER, lineId INTEGER REFERENCES lines, generated INTEGER
    );
    CREATE TABLE IF NOT EXISTS picks (
      userId INTEGER REFERENCES users, game INTEGER, innings INTEGER, over INTEGER,
      bucket TEXT CHECK(bucket IN ('0-5','6-10','11+')), points INTEGER,
      PRIMARY KEY(game,innings,over,userId)
    );
    CREATE INDEX IF NOT EXISTS picks_by_user ON picks(userId,game DESC,innings DESC,over DESC);
    CREATE TABLE IF NOT EXISTS chat (
      id INTEGER PRIMARY KEY, userId INTEGER REFERENCES users, text TEXT, timestamp INTEGER
    );
    CREATE INDEX IF NOT EXISTS chat_window ON chat(userId,timestamp);
    CREATE TABLE IF NOT EXISTS summaries (game INTEGER, innings INTEGER, data TEXT, PRIMARY KEY(game,innings));
    CREATE TABLE IF NOT EXISTS subscriptions (endpoint TEXT PRIMARY KEY, data TEXT);
  `)
  const sql = new Map()
  function query(body) {
    if (!sql.has(body)) sql.set(body, db.prepare(body))
    return sql.get(body)
  }
  function write(fn) {
    db.exec('BEGIN IMMEDIATE')
    try {
      const result = fn()
      db.exec('COMMIT')
      return result
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
  }
  function read(key) {
    return JSON.parse(query('SELECT value FROM settings WHERE key=?').get(key)?.value ?? 'null')
  }
  function save(key, value) {
    query('INSERT OR REPLACE INTO settings VALUES (?,?)').run(key, JSON.stringify(value))
  }
  function lineId(line) {
    query('INSERT OR IGNORE INTO lines(line) VALUES (?)').run(line)
    return query('SELECT id FROM lines WHERE line=?').get(line).id
  }
  function append(state, ball, commentary) {
    write(() => {
      query(`INSERT INTO balls VALUES ($seq,$game,$innings,$over,$number,$batterId,$event,$total,$wickets,
             $legalBalls,$overRuns,$ended,$timestamp,$lineId,0)`).run({
        ...ball,
        lineId: lineId(commentary),
      })
      save('state', state)
      if (expand(ball).overEnded) {
        const key = [ball.game, ball.innings, ball.over]
        for (const row of query(
          'SELECT userId,bucket FROM picks WHERE game=? AND innings=? AND over=?',
        ).all(...key)) {
          query('UPDATE picks SET points=? WHERE game=? AND innings=? AND over=? AND userId=?').run(
            points(row.bucket, ball.overRuns),
            ...key,
            row.userId,
          )
        }
      }
      if (ball.ended) {
        query(`DELETE FROM picks WHERE game=? AND innings=? AND over>? AND points IS NULL`).run(
          ball.game,
          ball.innings,
          ball.over,
        )
      }
    })
  }
  function balls(after, through, limit = 256) {
    return query(`SELECT b.*,l.line AS commentary FROM balls b JOIN lines l ON l.id=b.lineId
      WHERE b.seq>? AND b.seq<=? ORDER BY seq LIMIT ?`)
      .all(after, through, limit)
      .map(({ lineId, generated, ...row }) => expand({ ...row, source: generated ? 'ai' : 'local' }))
  }
  function updateLine(seq, commentary) {
    query('UPDATE balls SET lineId=?,generated=1 WHERE seq=?').run(lineId(commentary), seq)
  }
  function leaderboard() {
    return query(`SELECT u.id AS userId,u.name,COALESCE(sum(p.points),0) AS points,
        count(p.points) AS played, sum(CASE WHEN p.points=10 THEN 1 ELSE 0 END) AS correct
        FROM picks p JOIN users u ON p.userId=u.id GROUP BY u.id
        ORDER BY points DESC, correct DESC, u.id LIMIT 100`)
      .all()
      .map((row, i) => ({ rank: i + 1, ...row }))
  }
  function recent() {
    return query(
      `SELECT c.*,u.name FROM chat c JOIN users u ON u.id=c.userId ORDER BY c.id DESC LIMIT 60`,
    )
      .all()
      .reverse()
  }
  return {
    query,
    read,
    save,
    append,
    balls,
    updateLine,
    leaderboard,
    recent,
    load: () => read('state') ?? opening(),
    close: () => db.close(),
  }
}
