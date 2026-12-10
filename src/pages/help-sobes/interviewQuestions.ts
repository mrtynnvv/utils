export type ClassifyQuestion = (
  text: string,
  signal: AbortSignal,
  continuation?: string,
) => Promise<'answer' | 'wait' | 'ignore' | 'separate'>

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
    // The room can broadcast the accepted message before the POST returns.
    return [posting ? '' : context, ...turns, fragment].filter(Boolean).join(' ')
  }

  function publishDraft() {
    const text = draftText()
    options.onDraftChange?.(text, !!text && !posting && state !== 'forced')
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
        if (context.length > 8000)
          throw new Error('Вопрос длиннее 8000 символов. Задайте вопрос короче.')
        const next = turns[0]
        // Once the next turn is known to be independent, later speech cannot extend this question.
        if (state === 'ready' && !next && (speaking || pendingTranscripts)) return
        if (
          state === 'forced' ||
          state === 'separate' ||
          (state === 'ready' && !next)
        ) {
          if (!options.canSend()) return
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
        const combined = context ? context + ' ' + next : next
        // A ready question may have acquired a clarification while ASR or the room was busy.
        const decision =
          state === 'ready'
            ? await options.classify(context, current.signal, next)
            : await options.classify(combined, current.signal)
        if (current.signal.aborted) return
        if (decision === 'separate') {
          state = 'separate'
          continue
        }
        turns.shift()
        context = decision === 'ignore' ? '' : combined
        state = decision === 'answer' ? 'ready' : 'listening'
        publishDraft()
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
      publishDraft()
    },
    answerNow() {
      if (stopped || posting || state === 'forced') return
      const text = draftText()
      if (!text) return
      // A late classification must not consume this snapshot or block its delivery.
      worker?.abort()
      worker = undefined
      context = text
      turns.length = 0
      fragment = ''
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
      if (fragment) turns.push(fragment)
      fragment = ''
      void processPending()
    },
    processPending,
    stop,
  }
}
