export type QuestionDecision =
  | 'answer'
  | 'wait'
  | 'ignore'
  | 'separate'
  | {
      decision: 'answer' | 'wait' | 'ignore' | 'separate'
      question?: string
    }

export type ClassifyQuestion = (
  text: string,
  signal: AbortSignal,
  continuation?: string,
) => Promise<QuestionDecision>

const STREAM_SENTENCE_FLUSH = 280
const STREAM_MAX_FLUSH = 450
const MAX_BUFFER_CHARS = 3000
const MAX_QUEUED_TURNS = 8

export function trimSpeechBuffer(text: string, limit = MAX_BUFFER_CHARS) {
  const clean = text.trim()
  if (clean.length <= limit) return clean
  const tail = clean.slice(-limit)
  const sentence = tail.search(/(?<=[.?!…]\s)\S/u)
  if (sentence > 0 && sentence < limit / 2) return tail.slice(sentence)
  const word = tail.indexOf(' ')
  return word > 0 && word < 200 ? tail.slice(word + 1) : tail
}

export function createInterviewQuestions(options: {
  classify: ClassifyQuestion
  canSend: () => boolean
  send: (text: string) => Promise<boolean>
  fail: (error: unknown) => void
  onDraftChange?: (text: string, canAnswer: boolean) => void
}) {
  const turns: string[] = []
  let fragment = ''
  let context = ''
  let state: 'listening' | 'ready' | 'separate' | 'forced' = 'listening'
  let speaking = false
  let pendingTranscripts = 0
  let worker: AbortController | undefined
  let posting = false
  let stopped = false
  let retry: ReturnType<typeof setTimeout> | undefined

  function draftText() {
    // Only show speech once the classifier confirmed an unfinished or queued question.
    return posting ? '' : context
  }

  function publishDraft() {
    const text = draftText()
    options.onDraftChange?.(text, !!text && !posting && state !== 'forced')
  }

  function pushTurn(text: string) {
    const clean = trimSpeechBuffer(text)
    if (!clean) return
    if (turns.length >= MAX_QUEUED_TURNS) {
      turns[0] = trimSpeechBuffer(turns[0] + ' ' + turns[1]!)
      turns.splice(1, 1)
    }
    turns.push(clean)
  }

  function stop() {
    stopped = true
    worker?.abort()
    clearTimeout(retry)
    turns.length = 0
    fragment = context = ''
    publishDraft()
  }

  async function processPending() {
    if (worker || stopped) return
    const current = new AbortController()
    worker = current
    try {
      while (!current.signal.aborted) {
        context = trimSpeechBuffer(context)
        const next = turns[0]
        // Once the next turn is known to be independent, later speech cannot extend this question.
        if (state === 'ready' && !next && (speaking || pendingTranscripts)) {
          publishDraft()
          return
        }
        if (
          state === 'forced' ||
          state === 'separate' ||
          (state === 'ready' && !next)
        ) {
          if (!options.canSend()) {
            publishDraft()
            return
          }
          posting = true
          publishDraft()
          const sent = await options.send(context)
          if (current.signal.aborted) return
          posting = false
          if (!sent) {
            // Another listener may have posted before our busy update arrived.
            publishDraft()
            clearTimeout(retry)
            retry = setTimeout(processPending, 1000)
            return
          }
          clearTimeout(retry)
          context = ''
          state = 'listening'
          publishDraft()
          continue
        }
        if (!next) return
        const combined = trimSpeechBuffer(context ? context + ' ' + next : next)
        // A ready question may have acquired a clarification while ASR or the room was busy.
        const rawResult =
          state === 'ready'
            ? await options.classify(context, current.signal, next)
            : await options.classify(combined, current.signal)
        if (current.signal.aborted) return
        const result: {
          decision: 'answer' | 'wait' | 'ignore' | 'separate'
          question?: string
        } = typeof rawResult === 'string' ? { decision: rawResult } : rawResult
        if (result.decision === 'separate') {
          state = 'separate'
          continue
        }
        turns.shift()
        if (result.decision === 'ignore') {
          context = ''
          state = 'listening'
          publishDraft()
        } else if (result.decision === 'answer') {
          context = trimSpeechBuffer(result.question || combined)
          state = 'ready'
        } else {
          context = trimSpeechBuffer(result.question || combined)
          state = 'listening'
          publishDraft()
        }
      }
    } catch (error) {
      if (!current.signal.aborted) {
        stop()
        options.fail(error)
      }
    } finally {
      if (worker === current) worker = undefined
    }
  }

  return {
    append(text: string) {
      if (stopped || !text) return
      fragment = fragment ? fragment + ' ' + text : text
      if (
        fragment.length >= STREAM_MAX_FLUSH ||
        (fragment.length >= STREAM_SENTENCE_FLUSH &&
          /[.?!…]["»)]*$/u.test(fragment))
      ) {
        pushTurn(fragment)
        fragment = ''
        void processPending()
      }
    },
    answerNow() {
      if (stopped || posting || state === 'forced') return
      const text = draftText()
      if (!text) return
      // A late classification must not consume this snapshot or block its delivery.
      worker?.abort()
      worker = undefined
      context = trimSpeechBuffer(text)
      state = 'forced'
      publishDraft()
      void processPending()
    },
    onActivity(active: boolean) {
      speaking = active
      if (!active) pendingTranscripts++
    },
    onPause() {
      pendingTranscripts--
      if (fragment) pushTurn(fragment)
      fragment = ''
      void processPending()
    },
    processPending,
    stop,
  }
}
