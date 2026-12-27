import { $, all, esc, icon, time, scoreboard, scorecard, feed, leaderboard, messages } from './view.js'

const route = '/api/matches/demo'
const modal = $('#modal')
const read = (key) => {
  try {
    return JSON.parse(localStorage.getItem(key))
  } catch {
    return null
  }
}
function save(key, item) {
  try {
    localStorage.setItem(key, JSON.stringify(item))
  } catch {}
}
let auth = read('session')
let match,
  socket,
  retry,
  live = false,
  cursor = 0,
  backoff = 500,
  lastPacket = 0
let history = [],
  chat = [],
  board = [],
  picks = [],
  choice = '',
  windowId = '',
  shown = 16
let activeTab = 'feed',
  toastTimer,
  pendingAction,
  sending = false
const mobile = matchMedia('(max-width:815px)')
all('[data-icon]').forEach((i) => {
  i.outerHTML = icon(i.dataset.icon)
})

function notify(text) {
  $('#toast').textContent = text
  $('#toast').hidden = false
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => {
    $('#toast').hidden = true
  }, 4000)
}
async function api(path, body, token = auth?.token) {
  const headers = { 'Content-Type': 'application/json' }
  if (token) headers.Authorization = 'Bearer ' + token
  const response = await fetch(path, {
    headers,
    signal: AbortSignal.timeout(12000),
    ...(body === undefined ? {} : { method: 'POST', body: JSON.stringify(body) }),
  })
  const result = response.status === 204 ? {} : await response.json()
  if (!response.ok) {
    if (response.status === 401 && token && auth?.token === token) setSession(null)
    throw Error(result.error || 'Please try again.')
  }
  return result
}

function showStatus(text) {
  $('#status').hidden = !text
  $('#status').textContent = text
  $('#live').classList.toggle('idle', !live)
  $('#live').innerHTML = '<span></span>' + (live ? 'LIVE' : navigator.onLine ? 'SYNC' : 'OFFLINE')
  if (!live) $('#watching').textContent = match ? 'Saved score' : 'Connecting'
}

function renderFeed() {
  const filter = mobile.matches ? 'all' : $('#filter').value
  const group = history.filter((ball) => ball.game === match.game)
  const displayed = filter === 'all' ? group.slice(0, shown) : group
  feed(displayed, filter)
  $('#older').hidden =
    !group.length ||
    (displayed.length === group.length && (group.at(-1).seq === 1 || group.length < history.length))
}

function display() {
  if (!match) return
  scoreboard(match)
  renderFeed()
  predictions()
  if (document.body.dataset.page === 'scorecard') scorecard(match)
  if (document.body.dataset.page === 'leaderboard') leaderboard(board, picks, auth?.user)
}

function setPage() {
  const page = ['scorecard', 'leaderboard'].includes(location.hash.slice(1))
    ? location.hash.slice(1)
    : 'live'
  document.body.dataset.page = page
  all('nav a').forEach((a) => {
    if (a.hash === '#' + page) a.setAttribute('aria-current', 'page')
    else a.removeAttribute('aria-current')
  })
  $('#centre').hidden = page !== 'live'
  $('#scorecard').hidden = page !== 'scorecard'
  $('#leaderboard').hidden = page !== 'leaderboard'
  display()
  window.scrollTo(0, 0)
}
function tab(name) {
  activeTab = name
  document.body.dataset.tab = name
  all('[data-view]').forEach((b) => b.setAttribute('aria-pressed', b.dataset.view === name))
  $('#feed').hidden = $('.filter').hidden = name !== 'feed'
  $('#chat').hidden = name !== 'chat'
  if (name === 'chat') {
    $('#unread').hidden = true
    $('#messages').scrollTop = $('#messages').scrollHeight
  }
}
window.addEventListener('hashchange', setPage)
all('[data-view]').forEach((btn) => (btn.onclick = () => tab(btn.dataset.view)))
mobile.onchange = () => {
  if (!mobile.matches && ['ask', 'predict'].includes(activeTab)) tab('feed')
  if (match) renderFeed()
}
$('#filter').onchange = renderFeed
$('#older').onclick = async () => {
  try {
    if (shown >= history.length || $('#filter').value !== 'all') {
      const end = history.at(-1).seq - 1
      const { balls } = await api(route + '/balls?since=' + Math.max(end - 100, 0) + '&through=' + end)
      history.push(...balls.reverse().filter((b) => !history.some((h) => h.seq === b.seq)))
    }
    shown += 18
    renderFeed()
  } catch {
    notify('Could not load earlier deliveries.')
  }
}

function apply(data) {
  const { balls, chat: log, leaderboard: ranks, ...rest } = data
  match = rest
  cursor = data.seq
  history = balls.slice().reverse()
  chat = log
  board = ranks
  messages(chat)
  display()
}
function cache() {
  if (match)
    save('score', {
      ...match,
      balls: history.slice(0, 80).reverse(),
      leaderboard: [],
      chat: [],
      savedAt: Date.now(),
    })
}
function retryLater() {
  live = false
  clearTimeout(retry)
  const stamp = match
    ? ' Last update at ' + time(history[0]?.timestamp || match.savedAt || Date.now()) + '.'
    : ''
  showStatus((navigator.onLine ? 'Reconnecting to the match…' : 'You’re offline.') + stamp)
  retry = setTimeout(connect, backoff)
  backoff = Math.min(8000, backoff * 1.7)
}

async function connect() {
  clearTimeout(retry)
  if (!navigator.onLine) return retryLater()
  if (socket && socket.readyState < 2) return
  try {
    if (!match) {
      apply(await api(route))
      cache()
    }
    const url = new URL('/ws', location.href)
    url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:'
    url.search = new URLSearchParams({ matchId: 'demo', since: cursor, view: 1 })
    const ws = (socket = new WebSocket(url))
    lastPacket = Date.now()
    ws.onclose = (event) => {
      if (ws !== socket) return
      if (event.code === 1008) match = null
      retryLater()
    }
    ws.onmessage = async (event) => {
      if (socket !== ws) return
      lastPacket = Date.now()
      const msg = JSON.parse(event.data)
      if (msg.type === 'ball') {
        if (msg.seq <= cursor) return
        if (msg.seq !== cursor + 1) return ws.close()
        cursor = msg.seq
        if (msg.game !== history[0]?.game) shown = 16
        history.unshift(msg)
        if (history.length > 320) history.pop()
        if (msg.overEnded && live) refreshPicks()
      } else if (msg.type === 'state') {
        if (msg.match.seq !== cursor) return
        match = { ...msg.match, sides: match.sides }
        display()
        cache()
      } else if (msg.type === 'commentary') {
        const ball = history.find((b) => b.seq === msg.seq)
        if (ball) {
          ball.commentary = msg.commentary
          ball.source = msg.source
          const line = $(`[data-seq="${ball.seq}"] p`)
          if (line) {
            line.textContent = msg.commentary
            const row = line.closest('article')
            if (row === document.querySelector('.ball-row') && !row.querySelector('.model-marker'))
              row
                .querySelector('time')
                .insertAdjacentHTML('beforebegin', '<span class="model-marker">AI</span>')
          }
        }
      } else if (msg.type === 'chat') {
        addMessage(msg.message)
      } else if (msg.type === 'leaderboard') {
        board = msg.leaderboard
        leaderboard(board, picks, auth?.user)
      } else if (msg.type === 'summary' && msg.game === match.game) {
        match.cards[msg.innings - 1].summary = msg.summary
        display()
        cache()
      } else if (msg.type === 'ready') {
        try {
          const data = await api(route)
          if (ws !== socket || ws.readyState !== 1) return
          if (data.seq === cursor) {
            const earlier = history.filter((b) => b.seq < data.balls[0]?.seq)
            apply(data)
            history.push(...earlier)
          } else if (match.seq !== cursor) return ws.close()
          live = true
          backoff = 500
          showStatus('')
          refreshPicks()
          cache()
          display()
        } catch {
          ws.close()
        }
      }
    }
  } catch {
    retryLater()
  }
}
addEventListener('online', connect)
addEventListener('offline', () => {
  socket?.close()
  retryLater()
})
setInterval(() => {
  if (socket?.readyState < 2 && Date.now() - lastPacket > 9500) socket.close()
}, 3000)

function dialog(title, content) {
  $('#modal-title').textContent = title
  $('#modal-content').innerHTML = content
  if (!modal.open) modal.showModal()
}
$('#close').onclick = () => modal.close()
modal.addEventListener('click', (event) => {
  if (event.target === modal && !event.target.matches(':hover')) modal.close()
})

function setSession(session) {
  auth = session
  save('session', auth)
  $('#account span').textContent = auth?.user.name || 'Sign in'
  picks = []
  refreshPicks()
  display()
}
function signIn(action, signup = false) {
  pendingAction = action
  dialog(
    signup ? 'Create your fan account' : 'Sign in to Krikbuzz',
    `
    <p>Join fan chat, predict overs and track your points.</p>
    <form id="auth">
      ${signup ? '<label>Display name<input name="name" autocomplete="nickname" maxlength="36" required></label>' : ''}
      <label>Email<input name="email" type="email" autocomplete="email" required maxlength="254"></label>
      <label>Password<input name="password" type="password" autocomplete="${signup ? 'new' : 'current'}-password" minlength="8" maxlength="128" placeholder="At least 8 characters" required></label>
      <div class="error" role="alert"></div>
      <button class="primary">${signup ? 'Create account' : 'Sign in'}</button>
    </form>
    <button id="switch">${signup ? 'Already registered? Sign in' : 'New here? Create an account'}</button>`,
  )
  $('#switch').onclick = () => signIn(action, !signup)
  $('#auth input').focus()
  $('#auth').onsubmit = async (e) => {
    e.preventDefault()
    const form = e.currentTarget
    form.querySelector('button').disabled = true
    try {
      const result = await api(
        '/api/auth/' + (signup ? 'signup' : 'login'),
        Object.fromEntries(new FormData(form)),
        null,
      )
      setSession(result)
      modal.close()
      notify('Signed in as ' + auth.user.name)
      pendingAction?.()
    } catch (error) {
      form.querySelector('.error').textContent = error.message
    } finally {
      form.querySelector('button').disabled = false
    }
  }
}
$('#account').onclick = () => {
  if (!auth) return signIn()
  dialog(
    'Your account',
    `<p>${esc(auth.user.name)} · ${esc(auth.user.role)}<br>${esc(auth.user.email)}</p>
    <button class="primary" id="logout">${icon('LogOut')} Sign out</button>`,
  )
  $('#logout').onclick = async () => {
    try {
      await api('/api/auth/logout', {})
    } catch {}
    setSession(null)
    modal.close()
  }
}
async function refreshPicks() {
  if (!auth) return
  const current = auth
  try {
    const data = await api(route + '/predictions')
    if (auth === current) {
      picks = data.picks
      predictions()
      leaderboard(board, picks, auth.user)
    }
  } catch {}
}
const key = (p) => [p.game, p.innings, p.over].join(':')
function predictions() {
  if (!match) return
  const target = match.nextPrediction
  if (windowId !== key(target)) {
    choice = ''
    windowId = key(target)
  }
  const selected = picks.find((p) => key(p) === windowId)
  const side = match.sides[target.innings - 1].code
  $('#pick-question').innerHTML = `How many runs in <b>Over ${target.over}</b> for ${side}?`
  all('[data-bucket]').forEach((btn) => {
    btn.setAttribute('aria-pressed', btn.dataset.bucket === (selected?.bucket || choice))
    btn.disabled = Boolean(selected || sending)
  })
  $('#lock').disabled = Boolean(selected || sending)
  $('#lock').classList.toggle('complete', !!selected)
  $('#lock').innerHTML = selected
    ? icon('CircleCheck') + 'Prediction locked'
    : icon('LockKeyhole') + (sending ? 'Saving…' : 'Lock prediction')
  const previous = picks.find((p) => p.points !== null)
  $('#pick-result').textContent = previous
    ? `Last pick · Over ${previous.over} · +${previous.points} pts`
    : ''
}
all('[data-bucket]').forEach(
  (btn) =>
    (btn.onclick = () => {
      choice = btn.dataset.bucket
      predictions()
    }),
)
$('#rules').onclick = () =>
  dialog(
    'How predictions work',
    '<p>Pick a run range before the first delivery of the next over. Wides and no-balls count towards the total and lock the over.</p><p>Earn 10 points for an exact pick, 3 for the adjacent range and 0 otherwise. A shortened final over counts. Picks for overs never bowled are void.</p><p>Scores carry over across simulated matches. Ties go to the most exact picks, then the earliest account.</p>',
  )
$('#lock').onclick = async () => {
  if (!choice) return notify('Choose a run range first.')
  if (!live) return notify('Waiting for a live connection.')
  if (!auth) return signIn(() => notify('Check the current over and lock your pick.'))
  const data = { ...match.nextPrediction, bucket: choice }
  sending = true
  predictions()
  try {
    const { prediction } = await api(route + '/predictions', data)
    picks.unshift(prediction)
    notify('Prediction locked for over ' + data.over)
    await refreshPicks()
  } catch (error) {
    notify(error.message)
    refreshPicks()
  } finally {
    sending = false
    predictions()
  }
}

function addMessage(message) {
  if (chat.some((m) => m.id === message.id)) return
  chat.push(message)
  chat = chat.slice(-60)
  messages(chat)
  $('#unread').hidden = activeTab === 'chat'
}
$('#post').onsubmit = async (e) => {
  e.preventDefault()
  if (!auth) return signIn(() => $('#text').focus())
  const text = $('#text').value.trim()
  if (!text) return
  $('#post button').disabled = true
  try {
    const { message } = await api(route + '/chat', { text })
    addMessage(message)
    $('#text').value = ''
    $('#messages').scrollTop = $('#messages').scrollHeight
    $('#moderation').textContent = 'Keep it friendly. Chat is moderated.'
    $('#moderation').classList.remove('error')
  } catch (error) {
    $('#moderation').textContent = error.message
    $('#moderation').classList.add('error')
  } finally {
    $('#post button').disabled = false
  }
}

$('#question-form').onsubmit = async (event) => {
  event.preventDefault()
  const question = $('#question').value.trim()
  if (!question || $('#ask-submit').disabled) return
  $('#answer').textContent = 'Checking the scorecard…'
  $('#ask-submit').disabled = true
  try {
    const data = await api(route + '/ask', { question })
    $('#answer').innerHTML =
      `<strong>${esc(question)}</strong><span>${esc(data.answer)}</span><small>Through delivery #${data.seq}</small>`
    $('#question').value = ''
  } catch {
    $('#answer').textContent = 'Could not reach the match. Try again when connected.'
  } finally {
    $('#ask-submit').disabled = false
  }
}
all('#prompts button').forEach(
  (btn) =>
    (btn.onclick = () => {
      $('#question').value = btn.textContent
      $('#question-form').requestSubmit()
    }),
)
const Speech = window.SpeechRecognition || window.webkitSpeechRecognition
$('#voice').onclick = () => {
  if (!Speech) return notify('Voice input is unavailable in this browser. Type your question instead.')
  const mic = new Speech()
  mic.lang = 'en-IN'
  mic.onstart = () => {
    $('#voice').classList.add('recording')
    $('#question').placeholder = 'Listening…'
  }
  mic.onend = () => {
    $('#voice').classList.remove('recording')
    $('#question').placeholder = 'Ask about this match…'
  }
  mic.onerror = () => notify('Voice input failed. Check microphone access or type a question.')
  mic.onresult = (e) => {
    $('#question').value = e.results[0][0].transcript
    $('#question-form').requestSubmit()
  }
  mic.start()
}

const registration =
  'serviceWorker' in navigator ? navigator.serviceWorker.register('/sw.js').catch(() => null) : null
let subscription
function bell() {
  $('#alerts').setAttribute('aria-pressed', Boolean(subscription))
  $('#alerts').innerHTML = icon(subscription ? 'BellRing' : 'Bell')
}
registration?.then(async (sw) => {
  if (sw?.pushManager) {
    subscription = await sw.pushManager.getSubscription()
    bell()
  }
})
$('#alerts').onclick = () => {
  const supported = registration && 'PushManager' in window && 'Notification' in window
  dialog(
    'Wicket alerts',
    supported
      ? `<p>${subscription ? 'Wicket notifications are enabled on this device.' : 'Get a notification when a wicket falls, even with the match tab closed. This simulated match runs around the clock.'}</p>
      <button id="toggle-push" class="primary">${subscription ? 'Turn off alerts' : 'Enable alerts'}</button><p class="error" role="alert"></p>`
      : '<p>Web Push is unavailable here. Open this match over HTTPS in a browser with notifications enabled.</p>',
  )
  if (!supported) return
  $('#toggle-push').onclick = async (event) => {
    event.currentTarget.disabled = true
    try {
      if (subscription) {
        await api('/api/push', { endpoint: subscription.endpoint, remove: true })
        await subscription.unsubscribe()
        subscription = null
      } else {
        const permission = await Notification.requestPermission()
        if (permission !== 'granted') throw Error('Allow notifications in your browser settings first.')
        const sw = await navigator.serviceWorker.ready
        const { key } = await api('/api/push/key')
        const sub = await sw.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key })
        try {
          await api('/api/push', sub.toJSON())
        } catch (error) {
          await sub.unsubscribe()
          throw error
        }
        subscription = sub
      }
      bell()
      modal.close()
      notify(subscription ? 'Wicket alerts enabled.' : 'Wicket alerts off.')
    } catch (error) {
      if ($('#modal-content .error')) $('#modal-content .error').textContent = error.message
      if ($('#toggle-push')) $('#toggle-push').disabled = false
    }
  }
}

setPage()
tab('feed')
setSession(auth)
const saved = read('score')
if (saved?.sides && saved?.cards) {
  apply(saved)
  if (Date.now() - saved.savedAt > 3600000 && navigator.onLine) match = null
}
showStatus(match ? 'Restoring the live score…' : '')
connect()
