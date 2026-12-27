import test from 'node:test'
import assert from 'node:assert/strict'
import { opening, play, expand, nextPick, points } from '../server/cricket.js'

test('a wide locks predictions immediately, but only legal balls advance the over', () => {
  let state = opening()
  for (const outcome of ['Wd', 'Nb', '1', '2', '0', '4', 'W', '6']) {
    const next = play(state, outcome)
    state = next.state
    assert.equal(nextPick(state).over, 2)
    assert.equal(expand(next.delivery).legal, !['Wd', 'Nb'].includes(outcome))
  }
  const card = state.cards[0]
  assert.equal(card.overs, '1.0')
  assert.equal(card.runs, 15)
  assert.equal(card.runRate, 15)
  assert.equal(card.wickets, 1)
  assert.equal(card.extras, 2)
  assert.equal(card.batting[0].runs, 1)
  assert.equal(card.batting[1].runs, 6)
  assert.equal(card.bowling[9].wickets, 1)
  assert.equal(nextPick(play(state, 'Wd').state).over, 3)
})

test('points include both edges of each bucket', () => {
  assert.deepEqual(
    [5, 6, 10, 11].map((n) => points('0-5', n)),
    [10, 3, 3, 0],
  )
  assert.deepEqual(
    [5, 6, 10, 11].map((n) => points('11+', n)),
    [0, 3, 3, 10],
  )
  assert.deepEqual(
    [5, 6, 10, 11].map((n) => points('6-10', n)),
    [3, 10, 10, 3],
  )
})

test('sequence survives a target, a tie, and the next game', () => {
  let state = opening()
  for (let i = 0; i < 120; i++) state = play(state, '0').state
  assert.equal(state.target, 1)
  assert.equal(play(state, 'Wd').state.result, 'Australia won by 10 wickets')
  for (let i = 0; i < 10; i++) state = play(state, 'W').state
  assert.equal(state.result, 'Match tied')
  assert.deepEqual(nextPick(state), { game: 2, innings: 1, over: 1 })
  const ball = play(state, '1')
  assert.equal(ball.delivery.seq, 131)
  assert.equal(ball.state.cards.length, 1)
  assert.equal(ball.state.game, 2)
})
