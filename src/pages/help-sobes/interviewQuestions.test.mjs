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

test('answer now sends the visible wait question even while a follow-up classifier is unresolved', async () => {
  const preamble = 'Представьте таблицу заказов на десять миллионов строк.'
  const decision = Promise.withResolvers()
  const firstPost = Promise.withResolvers()
  const clarification = 'Как ускорить поиск по дате?'
  const next = 'Что такое прототип?'
  const sent = []
  const classified = []
  let draft = { text: '', canAnswer: false }
  let signal
  const listener = createInterviewQuestions({
    classify(text, current, extra) {
      classified.push(extra ? [text, extra] : text)
      if (extra) return Promise.resolve({ decision: 'separate' })
      if (text.includes(preamble) && !text.includes(clarification))
        return Promise.resolve({ decision: 'wait', question: preamble })
      if (text === preamble + ' ' + clarification) {
        signal = current
        return decision.promise
      }
      return Promise.resolve({ decision: 'answer', question: text })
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
  listener.append('У нас дружная команда. ' + preamble)
  // Unclassified raw speech must not appear in the preview box.
  assert.deepEqual(draft, { text: '', canAnswer: false })
  listener.onActivity(false)
  listener.onPause()
  //Wait for preamble classification:
  await setImmediate()
  assert.deepEqual(draft, { text: preamble, canAnswer: true })

  listener.onActivity(true)
  listener.append(clarification)
  listener.onActivity(false)
  listener.onPause()
  // While the follow-up classification is still in flight, preview shows only the confirmed wait text.
  assert.deepEqual(draft, { text: preamble, canAnswer: true })

  listener.answerNow()
  listener.answerNow()
  assert.equal(signal.aborted, true)
  assert.deepEqual(sent, [preamble])
  assert.deepEqual(draft, { text: '', canAnswer: false })

  listener.onActivity(true)
  listener.append(next)
  assert.deepEqual(draft, { text: '', canAnswer: false })
  listener.onActivity(false)
  listener.onPause()
  firstPost.resolve(true)
  await setImmediate()
  assert.deepEqual(sent, [preamble, clarification, next])
  decision.resolve('ignore')
  await setImmediate()
  assert.deepEqual(draft, { text: '', canAnswer: false })
})

test('a forced wait question survives a busy room and a conflicting post without leaking raw speech', async () => {
  const preamble = 'Представьте сервис очередей.'
  const attempts = []
  const next = 'Что такое индекс?'
  let busy = true
  let draft = { text: '', canAnswer: false }
  const listener = createInterviewQuestions({
    async classify(text) {
      return text === preamble
        ? { decision: 'wait', question: preamble }
        : { decision: 'answer', question: text }
    },
    canSend: () => !busy,
    async send(text) {
      attempts.push(text)
      return attempts.length > 1
    },
    onDraftChange: (text, canAnswer) => { draft = { text, canAnswer } },
    fail: assert.fail,
  })
  listener.onActivity(true)
  listener.append(preamble)
  listener.onActivity(false)
  listener.onPause()
  await setImmediate()
  assert.deepEqual(draft, { text: preamble, canAnswer: true })

  listener.answerNow()
  assert.deepEqual(draft, { text: preamble, canAnswer: false })
  listener.onActivity(true)
  listener.append(next)
  listener.onActivity(false)
  listener.onPause()
  assert.deepEqual(attempts, [])

  busy = false
  await listener.processPending()
  assert.deepEqual(attempts, [preamble])
  assert.deepEqual(draft, { text: preamble, canAnswer: false })
  await listener.processPending()
  assert.deepEqual(attempts, [preamble, preamble, next])
  assert.deepEqual(draft, { text: '', canAnswer: false })
  listener.stop()
  listener.append('Запоздавший текст')
  listener.answerNow()
  assert.deepEqual(attempts, [preamble, preamble, next])
  assert.deepEqual(draft, { text: '', canAnswer: false })
})

test('the draft hides chatter and ignore turns, showing only extracted wait questions', async () => {
  const accepted = Promise.withResolvers()
  const sent = []
  const preamble = 'Представьте, что сеть часто обрывается.'
  let draft = { text: '', canAnswer: false }
  const listener = createInterviewQuestions({
    async classify(text) {
      if (text.includes(preamble)) return { decision: 'wait', question: preamble }
      if (text.includes(question)) return { decision: 'answer', question }
      return { decision: 'ignore' }
    },
    canSend: () => true,
    async send(text) {
      sent.push(text)
      return accepted.promise
    },
    onDraftChange: (text, canAnswer) => { draft = { text, canAnswer } },
    fail: assert.fail,
  })
  for (const text of ['Хорошо слышно?', 'Мы продуктовая компания. ' + question]) {
    listener.onActivity(true)
    listener.append(text)
    assert.deepEqual(draft, { text: '', canAnswer: false })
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
  listener.append('Немного вводной про команду. ' + preamble)
  assert.deepEqual(draft, { text: '', canAnswer: false })
  listener.onActivity(false)
  listener.onPause()
  await setImmediate()
  assert.deepEqual(draft, { text: preamble, canAnswer: true })
  assert.deepEqual(sent, [question])
  listener.answerNow()
  assert.deepEqual(sent, [question, preamble])
})

test('long continuous company talk without 1.6s pauses never overflows 8000 chars and extracts the final question', async () => {
  const realQuestion = 'Чем управляемые блокировки в 1С отличаются от автоматических?'
  const drafts = []
  const classifiedLengths = []
  const sent = []
  const listener = createInterviewQuestions({
    async classify(text) {
      classifiedLengths.push(text.length)
      assert.ok(text.length <= 3000, `expected buffer <= 3000, got ${text.length}`)
      if (text.includes(realQuestion)) {
        return { decision: 'answer', question: realQuestion }
      }
      return { decision: 'ignore' }
    },
    canSend: () => true,
    async send(text) {
      sent.push(text)
      return true
    },
    onDraftChange: (text) => {
      if (text) drafts.push(text)
    },
    fail: assert.fail,
  })

  listener.onActivity(true)
  const paragraph =
    'Мы продуктовая компания, у нас сорок баз на 1С ERP, двухнедельные спринты, код-ревью и автотесты.'
  // Push > 12,000 characters of continuous monologue with ZERO onPause() calls!
  for (let i = 0; i < 130; i++) {
    listener.append(paragraph)
    await setImmediate()
  }
  assert.ok(classifiedLengths.length >= 30)
  assert.deepEqual(drafts, [])
  assert.deepEqual(sent, [])

  // Now the interviewer finally asks a question at the end of the monologue and pauses.
  listener.append('А теперь вопрос к вам. ' + realQuestion)
  listener.onActivity(false)
  listener.onPause()
  await setImmediate()

  assert.deepEqual(drafts, [])
  assert.deepEqual(sent, [realQuestion])
})
