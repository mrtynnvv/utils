import assert from 'node:assert/strict'
import test from 'node:test'
import {
  FINAL_TEXT,
  SANTA_QUESTIONS,
  WELCOME_TEXT,
  deriveStageAndMessages,
  formatAnswersSummary,
} from './questions.ts'

test('starts at welcome stage when session has not started', () => {
  const res = deriveStageAndMessages({ startedAt: null, updatedAt: null, answers: [] })
  assert.equal(res.stage, 'welcome')
  assert.equal(res.messages.length, 1)
  assert.equal(res.messages[0].text, WELCOME_TEXT)
})

test('resumes at next unanswered question after partial completion', () => {
  const res = deriveStageAndMessages({
    startedAt: '2026-12-23T17:00:00.000Z',
    updatedAt: '2026-12-23T17:01:00.000Z',
    answers: [
      { questionIndex: 0, optionKey: 'а', answeredAt: '2026-12-23T17:00:20.000Z' },
      { questionIndex: 1, optionKey: 'б', answeredAt: '2026-12-23T17:01:00.000Z' },
    ],
  })
  assert.equal(res.stage, 2)
  assert.equal(res.messages.at(-1)?.text, `3) ${SANTA_QUESTIONS[2].title}`)
})

test('reaches done stage with final message and formats summary when all 5 answered', () => {
  const state = {
    startedAt: '2026-12-23T17:00:00.000Z',
    updatedAt: '2026-12-23T17:02:00.000Z',
    answers: [
      { questionIndex: 0, optionKey: 'а', answeredAt: '2026-12-23T17:00:10.000Z' },
      { questionIndex: 1, optionKey: 'б', answeredAt: '2026-12-23T17:00:20.000Z' },
      { questionIndex: 2, optionKey: 'в', answeredAt: '2026-12-23T17:00:30.000Z' },
      { questionIndex: 3, optionKey: 'а', answeredAt: '2026-12-23T17:00:40.000Z' },
      { questionIndex: 4, optionKey: 'г', answeredAt: '2026-12-23T17:00:50.000Z' },
    ],
  }
  const res = deriveStageAndMessages(state)
  assert.equal(res.stage, 'done')
  assert.equal(res.messages.at(-1)?.text, FINAL_TEXT)

  const summary = formatAnswersSummary(state)
  assert.match(summary, /1\) Чем бы согрелся этой зимой\?/)
  assert.match(summary, /а\) Плед/)
  assert.match(summary, /г\) Полный сюрприз/)

  // Rolling back last answer from done returns cleanly to question 5
  const rolledBackFromDone = deriveStageAndMessages({
    ...state,
    answers: state.answers.slice(0, 4),
  })
  assert.equal(rolledBackFromDone.stage, 4)
  assert.equal(rolledBackFromDone.messages.at(-1)?.text, `5) ${SANTA_QUESTIONS[4].title}`)
})
