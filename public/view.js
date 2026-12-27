export const $ = (selector) => document.querySelector(selector)
export const all = (selector) => [...document.querySelectorAll(selector)]
export const esc = (value) =>
  String(value).replace(
    /[&<>"']/g,
    (s) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[s],
  )
export const icon = (name) =>
  `<svg class="icon" aria-hidden="true"><use href="/icons.svg#${name}"></use></svg>`
export const time = (ms) =>
  new Date(ms).toLocaleTimeString('en-IN', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  })
export const empty = (symbol, title, desc) =>
  `<div class="empty">${icon(symbol)}<b>${title}</b>${desc}</div>`
const bat =
  '<svg class="bat" viewBox="0 0 24 24" aria-label="Batting"><path d="m2 17 12-12 5 5L7 22zM16 5l5-5 3 3-5 5z"/></svg>'
const chip = (event) => {
  const color = { W: 'out', 4: 'four', 6: 'six', Wd: 'extra', Nb: 'extra', '': 'unused' }[event] || ''
  return `<span class="ball ${color}">${event}</span>`
}

export function scoreboard(match) {
  const { cards, sides, innings, result, target } = match
  const card = cards.at(-1)
  const chase = innings === 2
  const left = 120 - card.legalBalls
  const need = target - card.runs
  $('#innings').textContent = chase ? '2nd innings' : '1st innings'
  $('#watching').textContent = Math.max(1, match.viewers) + ' watching'
  $('#teams').innerHTML = [innings - 1, 2 - innings]
    .map((i, n) => {
      const line = cards[i]
      const figures = line
        ? `<strong>${line.runs}/${line.wickets}</strong><span>(${line.overs} ov)</span>`
        : '<span>Yet to bat</span>'
      return `<div class="team ${n ? 'second' : ''}"><img src="/${sides[i].flag}.svg" alt="${sides[i].name}"><b>${sides[i].code}${!n && !card.ended ? bat : ''}</b>${figures}</div>`
    })
    .join('')
  $('#equation').textContent =
    result ||
    (chase
      ? `Australia need ${need} run${need === 1 ? '' : 's'} from ${left} ball${left === 1 ? '' : 's'}`
      : card.ended
        ? `Australia need ${target} to win`
        : 'India won the toss and chose to bat')
  if (card.freeHit && !card.ended) $('#equation').textContent += ' · Free hit'
  const metric = (label, val) => `<span>${label}<b>${val}</b></span>`
  $('#metrics').innerHTML =
    metric('CRR', card.runRate.toFixed(2)) +
    (chase
      ? metric('Target', target) + (result ? '' : metric('RRR', ((need * 6) / left).toFixed(2)))
      : metric('Projected', Math.round(card.runRate * 20)))
  const remaining = 6 - card.current.filter((e) => e !== 'Wd' && e !== 'Nb').length
  $('#thisOver').innerHTML =
    '<span>This over</span>' + card.current.map(chip).join('') + chip('').repeat(remaining)
  $('#ai-status').textContent =
    match.ai === 'online'
      ? 'Groq connected'
      : match.ai === 'flan-t5'
        ? 'FLAN-T5 connected'
        : match.ai === 'connecting'
          ? 'AI connecting'
          : 'Local commentary'
  $('#batters').innerHTML = card.ended
    ? '<p>Innings complete</p>'
    : [card.striker, card.partner]
        .map((n, i) => {
          const p = card.batting[n]
          return `<div class="mini-row">${p.name}${i ? '' : ' *'}<b>${p.runs} <span>(${p.balls})</span></b></div>`
        })
        .join('')
}

export function feed(balls, filter) {
  const filtered = balls.filter(
    (ball) =>
      filter === 'all' ||
      (filter === 'high' && ['4', '6', 'W'].includes(ball.event)) ||
      (filter === 'wicket' && ball.wicket) ||
      (filter === 'bound' && [4, 6].includes(ball.runs)),
  )
  $('#deliveries').innerHTML =
    filtered
      .map((ball) => {
        const header = ball.overEnded
          ? `<div class="over-break"><span>${ball.inningsEnded ? 'End of innings' : 'End of over ' + ball.over} · ${ball.overRuns} runs</span><b>${ball.innings === 1 ? 'IND' : 'AUS'} ${ball.total}/${ball.wickets}</b></div>`
          : ''
        const label = ball.over - 1 + '.' + ball.number
        return `${header}<article class="ball-row" data-seq="${ball.seq}">
      <span class="over-time">${label}</span>${chip(ball.event)}
      <div class="ball-content">
        <div class="meta">${ball.bowler} to ${ball.batter}${ball.source === 'ai' && ball === filtered[0] ? '<span class="model-marker">AI</span>' : ''}<time>${time(ball.timestamp)}</time></div>
        <p>${esc(ball.commentary)}</p>
      </div>
    </article>`
      })
      .join('') || empty('Activity', 'No matching balls yet', 'New deliveries will appear here.')
}

function table(headers, rows) {
  return `<div class="table-wrap"><table><thead><tr>${headers.map((h) => `<th scope="col">${h}</th>`).join('')}</tr></thead><tbody>${rows.map((cols) => `<tr class="${cols.me ? 'me' : ''}">${cols.map((x) => `<td>${x}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`
}
function chart(card) {
  const high = Math.max(1, ...card.overRuns)
  const columns = Array.from({ length: 20 }, (_, i) => {
    const r = card.overRuns[i]
    const active =
      i === card.overRuns.length - 1 &&
      !card.ended &&
      card.current.filter((b) => b !== 'Wd' && b !== 'Nb').length < 6
    const state = r === undefined ? 'unplayed' : active ? 'current' : r === high ? 'best' : ''
    const height = r ? (66 * r) / high : 3
    const label = `Over ${i + 1}, ${r === undefined ? 'not played' : r + ' runs'}`
    return `<div class="bar ${state}" role="img" aria-label="${label}" title="${label}"><b>${r ?? ''}</b><span style="height:${height}px"></span><small>${i + 1}</small></div>`
  }).join('')
  return `<div class="runs-chart"><h3>Runs by over</h3><div class="bars">${columns}</div></div>`
}
export function scorecard({ cards, sides, previous }) {
  $('#tables').innerHTML = cards
    .slice()
    .reverse()
    .map((card) => {
      const side = sides[card.number - 1]
      const title = `<div class="table-title"><img src="/${side.flag}.svg" alt="">${side.name}<b>${card.runs}/${card.wickets} (${card.overs})</b></div>`
      const batters = card.batting.filter(
        (p, i) => p.balls || (!card.ended && [card.striker, card.partner].includes(i)),
      )
      const batting = table(
        ['Batting', 'R', 'B', '4s', '6s', 'SR'],
        batters.map((p) => [
          `<b>${p.name}${!card.ended && p === card.batting[card.striker] ? ' *' : ''}</b><small>${p.out || 'not out'}</small>`,
          `<b>${p.runs}</b>`,
          p.balls,
          p.fours,
          p.sixes,
          p.balls ? ((p.runs * 100) / p.balls).toFixed(1) : '–',
        ]),
      )
      const bowling = table(
        ['Bowling', 'O', 'R', 'W', 'Econ'],
        card.bowling
          .filter((p) => p.deliveries)
          .map((p) => [
            p.name,
            Math.floor(p.balls / 6) + '.' + (p.balls % 6),
            p.runs,
            `<b>${p.wickets}</b>`,
            p.balls ? ((p.runs * 6) / p.balls).toFixed(2) : '–',
          ]),
      )
      const summary = card.summary
        ? `<div class="summary"><b>${card.summary.source === 'ai' ? 'AI ' : ''}Innings highlights</b><ul>${card.summary.highlights.map((h) => `<li>${esc(h)}</li>`).join('')}</ul></div>`
        : ''
      return (
        title +
        summary +
        chart(card) +
        batting +
        `<div class="description">Extras <b>${card.extras}</b> · Run rate <b>${card.runRate.toFixed(2)}</b></div>` +
        bowling
      )
    })
    .join('')
  if (previous) {
    $('#tables').insertAdjacentHTML(
      'beforeend',
      `<h3 class="table-title">Previous match · ${esc(previous.result)}</h3>` +
        previous.summaries
          .filter(Boolean)
          .map(
            (s) =>
              `<div class="summary"><b>${esc(s.headline)}</b><ul>${s.highlights.map((h) => `<li>${esc(h)}</li>`).join('')}</ul></div>`,
          )
          .join(''),
    )
  }
}

export function leaderboard(rows, picks, user) {
  $('#ranking').innerHTML = rows.length
    ? table(
        ['Fan', 'Played', 'Exact', 'Points'],
        rows.map((row) => {
          const cells = [
            `${row.rank}. &nbsp;${esc(row.name)}${user?.id === row.userId ? ' (you)' : ''}`,
            row.played,
            row.correct,
            `<b>${row.points}</b>`,
          ]
          cells.me = user?.id === row.userId
          return cells
        }),
      )
    : empty('Trophy', 'The first spot is open', 'Make a prediction to join the leaderboard.')
  $('#history').innerHTML = picks.length
    ? '<h3 class="table-title">Your latest picks</h3>' +
      table(
        ['Match', 'Innings', 'Over', 'Pick', 'Points'],
        picks.map((p) => [p.game, p.innings, p.over, p.bucket, p.points ?? 'Pending']),
      )
    : ''
}
export function messages(rows) {
  const box = $('#messages')
  const nearBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 95
  box.innerHTML =
    rows
      .map(
        (msg) =>
          `<div class="chat-line"><span class="avatar">${esc([...msg.name][0].toUpperCase())}</span><div><div class="chat-name">${esc(msg.name)}<small>${time(msg.timestamp)}</small></div>${esc(msg.text)}</div></div>`,
      )
      .join('') ||
    empty('MessagesSquare', 'Start the conversation', 'Share your take on the match with other fans.')
  if (nearBottom) box.scrollTop = box.scrollHeight
}
