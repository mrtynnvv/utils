import assert from 'node:assert/strict'
import test from 'node:test'
import { setImmediate } from 'node:timers/promises'

import { createInterviewQuestions } from './interviewQuestions.ts'

const question = 'Что такое замыкание?'

for (const { continuation, decision, expected } of [
  {
    continuation: 'Покажите на примере счётчика.',
    decision: 'answer',
    expected: ['Что такое замыкание? Покажите на примере счётчика.'],
  },
  {
    continuation: 'Для чего нужен индекс в базе данных?',
    decision: 'separate',
    expected: [question, 'Для чего нужен индекс в базе данных?'],
  },
]) {
  test(`awaits transcription of resumed speech before deciding ${decision}`, async () => {
    const firstDecision = Promise.withResolvers()
    const decisions = []
    const sent = []
    const listener = createInterviewQuestions({
      classify(text, _signal, extra) {
        decisions.push([text, extra])
        if (extra) return Promise.resolve(decision)
        return text === question ? firstDecision.promise : Promise.resolve('answer')
      },
      canSend: () => true,
      async send(text) {
        sent.push(text)
        return true
      },
      consume() {},
      fail: assert.fail,
    })

    listener.onActivity(true)
    listener.onActivity(false)
    listener.append(question)
    listener.onPause()

    listener.onActivity(true)
    firstDecision.resolve('answer')
    await setImmediate()
    assert.deepEqual(sent, [])

    // The quiet signal arrives before the ASR result for the same audio.
    listener.onActivity(false)
    await setImmediate()
    assert.deepEqual(sent, [])
    listener.append(continuation)
    listener.onPause()
    await setImmediate()

    assert.deepEqual(decisions[1], [question, continuation])
    assert.deepEqual(sent, expected)
  })
}

test('stopping a session cancels classification and suppresses a late answer', async () => {
  const decision = Promise.withResolvers()
  let signal
  const sent = []
  const listener = createInterviewQuestions({
    classify(_text, current) {
      signal = current
      return decision.promise
    },
    canSend: () => true,
    async send(text) {
      sent.push(text)
      return true
    },
    consume() {},
    fail: assert.fail,
  })

  listener.onActivity(true)
  listener.onActivity(false)
  listener.append(question)
  listener.onPause()
  listener.stop()
  assert.equal(signal.aborted, true)
  decision.resolve('answer')
  await setImmediate()
  assert.deepEqual(sent, [])
})

test('a confirmed independent question can be sent while a later turn is transcribing', async () => {
  const second = 'Для чего нужен кэш?'
  const third = 'Зачем нужна очередь?'
  const firstDecision = Promise.withResolvers()
  const comparison = Promise.withResolvers()
  const compared = []
  const sent = []
  let busy = true
  const listener = createInterviewQuestions({
    async classify(text, _signal, extra) {
      if (extra) {
        compared.push([text, extra])
        return text === question ? comparison.promise : 'separate'
      }
      return text === question ? firstDecision.promise : 'answer'
    },
    canSend: () => !busy,
    async send(text) {
      sent.push(text)
      return true
    },
    consume() {},
    fail: assert.fail,
  })

  for (const text of [question, second]) {
    listener.onActivity(true)
    listener.onActivity(false)
    listener.append(text)
    listener.onPause()
  }
  listener.onActivity(true)
  firstDecision.resolve('answer')
  await setImmediate()
  assert.deepEqual(compared, [[question, second]])

  comparison.resolve('separate')
  await setImmediate()
  assert.deepEqual(sent, [])

  listener.onActivity(false)
  busy = false
  await listener.processPending()
  assert.deepEqual(sent, [question])

  listener.append(third)
  listener.onPause()
  await setImmediate()
  await listener.processPending()
  assert.deepEqual(compared, [[question, second], [second, third]])
  assert.deepEqual(sent, [question, second, third])
})
