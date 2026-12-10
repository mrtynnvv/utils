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

test('answer now sends the visible transcript even while its classifier is unresolved', async () => {
  const decision = Promise.withResolvers()
  const firstPost = Promise.withResolvers()
  const clarification = 'Покажите пример.'
  const next = 'Что такое прототип?'
  const sent = []
  const classified = []
  let draft, signal
  const listener = createInterviewQuestions({
    classify(text, current) {
      classified.push(text)
      if (text !== question) return Promise.resolve('answer')
      signal = current
      return decision.promise
    },
    canSend: () => true,
    async send(text) {
      sent.push(text)
      return sent.length === 1 ? firstPost.promise : true
    },
    onDraftChange: (text, canAnswer) => { draft = { text, canAnswer } },
    fail: assert.fail,
  })

  listener.onActivity(true)
  listener.append(question)
  assert.deepEqual(draft, { text: question, canAnswer: true })
  listener.onActivity(false)
  listener.onPause()
  listener.onActivity(true)
  listener.append(clarification)
  const combined = question + ' ' + clarification
  assert.deepEqual(draft, { text: combined, canAnswer: true })
  listener.answerNow()
  listener.answerNow()
  assert.equal(signal.aborted, true)
  assert.deepEqual(sent, [combined])
  assert.deepEqual(draft, { text: '', canAnswer: false })

  listener.append(next)
  assert.deepEqual(draft, { text: next, canAnswer: false })
  listener.onActivity(false)
  listener.onPause()
  firstPost.resolve(true)
  await setImmediate()
  assert.deepEqual(sent, [combined, next])
  assert.deepEqual(classified, [question, next])
  decision.resolve('ignore')
  await setImmediate()
  assert.deepEqual(draft, { text: '', canAnswer: false })
})

test('a manual question queued before a pause survives a busy room and a conflicting post', async () => {
  const attempts = []
  const next = 'Следующая тема.'
  let busy = true
  let draft
  const listener = createInterviewQuestions({
    classify: assert.fail,
    canSend: () => !busy,
    async send(text) {
      attempts.push(text)
      return attempts.length > 1
    },
    onDraftChange: (text, canAnswer) => { draft = { text, canAnswer } },
    fail: assert.fail,
  })
  listener.onActivity(true)
  listener.append(question)
  listener.answerNow()
  assert.deepEqual(draft, { text: question, canAnswer: false })
  listener.append(next)
  listener.answerNow()
  assert.deepEqual(attempts, [])
  busy = false
  await listener.processPending()
  assert.deepEqual(attempts, [question])
  assert.deepEqual(draft, { text: question + ' ' + next, canAnswer: false })
  listener.answerNow()
  await listener.processPending()
  assert.deepEqual(attempts, [question, question])
  assert.deepEqual(draft, { text: next, canAnswer: true })
  listener.stop()
  listener.append('Запоздавший текст')
  listener.answerNow()
  assert.deepEqual(attempts, [question, question])
  assert.deepEqual(draft, { text: '', canAnswer: false })
})

test('the draft follows ignore, automatic answer and wait decisions', async () => {
  const accepted = Promise.withResolvers()
  const sent = []
  const preamble = 'Представьте, что сеть часто обрывается.'
  let draft
  const listener = createInterviewQuestions({
    async classify(text) {
      if (text === preamble) return 'wait'
      return text === question ? 'answer' : 'ignore'
    },
    canSend: () => true,
    async send(text) {
      sent.push(text)
      return accepted.promise
    },
    onDraftChange: (text, canAnswer) => { draft = { text, canAnswer } },
    fail: assert.fail,
  })
  for (const text of ['Хорошо слышно?', question]) {
    listener.onActivity(true)
    listener.append(text)
    assert.deepEqual(draft, { text, canAnswer: true })
    listener.onActivity(false)
    listener.onPause()
    await setImmediate()
    assert.deepEqual(draft, { text: '', canAnswer: false })
    listener.answerNow()
  }
  assert.deepEqual(sent, [question])
  accepted.resolve(true)
  await setImmediate()
  listener.answerNow()
  assert.deepEqual(sent, [question])

  listener.onActivity(true)
  listener.append(preamble)
  listener.onActivity(false)
  listener.onPause()
  await setImmediate()
  assert.deepEqual(draft, { text: preamble, canAnswer: true })
  assert.deepEqual(sent, [question])
  listener.answerNow()
  assert.deepEqual(sent, [question, preamble])
})
