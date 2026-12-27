export const sides = [
  {
    name: 'India',
    code: 'IND',
    flag: 'in',
    players: [
      'Rohit Sharma',
      'Shubman Gill',
      'Virat Kohli',
      'Suryakumar Yadav',
      'Rishabh Pant',
      'Hardik Pandya',
      'Ravindra Jadeja',
      'Axar Patel',
      'Kuldeep Yadav',
      'Jasprit Bumrah',
      'Arshdeep Singh',
    ],
  },
  {
    name: 'Australia',
    code: 'AUS',
    flag: 'au',
    players: [
      'Travis Head',
      'Mitchell Marsh',
      'Glenn Maxwell',
      'Steve Smith',
      'Josh Inglis',
      'Tim David',
      'Marcus Stoinis',
      'Pat Cummins',
      'Mitchell Starc',
      'Adam Zampa',
      'Josh Hazlewood',
    ],
  },
]

export const buckets = ['0-5', '6-10', '11+']
export const overs = (n) => Math.floor(n / 6) + '.' + (n % 6)
export const rate = (runs, balls) => (balls ? +((6 * runs) / balls).toFixed(2) : 0)
export const bucketFor = (runs) => buckets[Number(runs > 5) + Number(runs > 10)]
export const points = (pick, runs) =>
  [10, 3, 0][Math.abs(buckets.indexOf(pick) - buckets.indexOf(bucketFor(runs)))]
export const bowlerFor = (over) => [9, 10, 7, 8, 6][(over - 1) % 5]

function innings(number) {
  return {
    number,
    runs: 0,
    wickets: 0,
    legalBalls: 0,
    extras: 0,
    striker: 0,
    partner: 1,
    overs: '0.0',
    runRate: 0,
    overRuns: [],
    current: [],
    freeHit: false,
    batting: sides[number - 1].players.map((name) => ({
      name,
      runs: 0,
      balls: 0,
      fours: 0,
      sixes: 0,
      out: '',
    })),
    bowling: sides[2 - number].players.map((name) => ({
      name,
      runs: 0,
      balls: 0,
      wickets: 0,
      deliveries: 0,
    })),
    ended: false,
    summary: null,
  }
}

export function opening(game = 1, seq = 0) {
  return { game, seq, innings: 1, cards: [innings(1)], result: '', target: null }
}

export function nextPick(state) {
  const card = state.cards.at(-1)
  if (state.result) return { game: state.game + 1, innings: 1, over: 1 }
  const over = card.overRuns.length + 1
  if (card.ended || over > 20) {
    return state.innings === 1
      ? { game: state.game, innings: 2, over: 1 }
      : { game: state.game + 1, innings: 1, over: 1 }
  }
  return { game: state.game, innings: state.innings, over }
}

export function draw(freeHit) {
  const n = Math.random()
  if (n < 0.027) return 'Wd'
  if (n < 0.04) return 'Nb'
  if (n < 0.09 && !freeHit) return 'W'
  if (n < 0.38) return '0'
  if (n < 0.72) return '1'
  if (n < 0.82) return '2'
  if (n < 0.835) return '3'
  if (n < 0.95) return '4'
  return '6'
}

export function play(previous, forced, timestamp = Date.now()) {
  const state = previous.result ? opening(previous.game + 1, previous.seq) : structuredClone(previous)
  if (state.cards.at(-1).ended) {
    state.innings = 2
    state.cards.push(innings(2))
  }
  const card = state.cards.at(-1)
  const over = Math.floor(card.legalBalls / 6) + 1
  const number = (card.legalBalls % 6) + 1
  const bowlerId = bowlerFor(over)
  const batterId = card.striker
  const bowler = card.bowling[bowlerId]
  const bat = card.batting[batterId]
  const event = forced ?? draw(card.freeHit)
  const legal = event !== 'Wd' && event !== 'Nb'
  const wicket = event === 'W'
  const runs = !legal ? 1 : wicket ? 0 : Number(event)
  if (card.overRuns.length < over) {
    card.current = []
    card.overRuns.push(0)
  }
  card.overRuns[over - 1] += runs
  card.current.push(event)
  card.runs += runs
  bowler.deliveries++
  bowler.runs += runs
  if (!legal) {
    card.extras++
    if (event === 'Nb') card.freeHit = true
  } else {
    card.legalBalls++
    card.freeHit = false
    bowler.balls++
    bat.balls++
    bat.runs += runs
    if (runs === 4) bat.fours++
    if (runs === 6) bat.sixes++
    if (wicket) {
      bowler.wickets++
      card.wickets++
      bat.out = 'b ' + bowler.name
      if (card.wickets < 10) card.striker = card.wickets + 1
    }
    if (runs % 2) [card.striker, card.partner] = [card.partner, card.striker]
    if (number === 6) [card.striker, card.partner] = [card.partner, card.striker]
  }
  card.overs = overs(card.legalBalls)
  card.runRate = rate(card.runs, card.legalBalls)
  card.ended =
    card.wickets === 10 || card.legalBalls === 120 || (state.innings === 2 && card.runs >= state.target)
  if (card.ended && state.innings === 1) state.target = card.runs + 1
  if (card.ended && state.innings === 2) {
    const margin = state.target - 1 - card.runs
    state.result =
      margin < 0
        ? `Australia won by ${10 - card.wickets} wicket${card.wickets === 9 ? '' : 's'}`
        : margin === 0
          ? 'Match tied'
          : `India won by ${margin} run${margin === 1 ? '' : 's'}`
  }
  const delivery = {
    seq: ++state.seq,
    game: state.game,
    innings: state.innings,
    over,
    number,
    batterId,
    event,
    total: card.runs,
    wickets: card.wickets,
    legalBalls: card.legalBalls,
    overRuns: card.overRuns.at(-1),
    ended: Number(card.ended),
    timestamp,
  }
  return { state, delivery }
}

export function expand(row) {
  const { batterId, ended, ...rest } = row
  const legal = !['Wd', 'Nb'].includes(row.event)
  return {
    type: 'ball',
    matchId: 'demo',
    ...rest,
    batter: sides[row.innings - 1].players[batterId],
    bowler: sides[2 - row.innings].players[bowlerFor(row.over)],
    legal,
    wicket: row.event === 'W',
    runs: legal ? Number(row.event) || 0 : 1,
    overs: overs(row.legalBalls),
    runRate: rate(row.total, row.legalBalls),
    overEnded: Boolean(ended || (legal && row.number === 6)),
    inningsEnded: Boolean(ended),
  }
}
