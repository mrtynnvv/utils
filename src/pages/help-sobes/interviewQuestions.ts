export type ClassifyQuestion = (
  text: string,
  signal: AbortSignal,
  continuation?: string,
) => Promise<'answer' | 'wait' | 'ignore' | 'separate'>

export function createInterviewQuestions(options: {
  classify: ClassifyQuestion
  canSend: () => boolean
  send: (text: string) => Promise<boolean>
  consume: (text: string) => void
  fail: (error: unknown) => void
}) {
  const controller = new AbortController()
  const turns: string[] = []
  let fragment = ''
  let context = ''
  let state: 'listening' | 'ready' | 'separate' = 'listening'
  let speaking = false
  let pendingTranscripts = 0
  let working = false
  let retry: ReturnType<typeof setTimeout> | undefined

  function stop() {
    controller.abort()
    clearTimeout(retry)
    turns.length = 0
  }

  async function processPending() {
    if (working || controller.signal.aborted) return
    working = true
    try {
      while (!controller.signal.aborted) {
        const next = turns[0]
        // Once the next turn is known to be independent, later speech cannot extend this question.
        if (state === 'ready' && !next && (speaking || pendingTranscripts)) return
        if (state === 'separate' || (state === 'ready' && !next)) {
          if (!options.canSend()) return
          if (!(await options.send(context))) {
            // Another listener may have posted before our busy update arrived.
            if (!controller.signal.aborted) {
              clearTimeout(retry)
              retry = setTimeout(processPending, 1000)
            }
            return
          }
          options.consume(context)
          context = ''
          state = 'listening'
          continue
        }
        if (!next) return
        const combined = context ? context + ' ' + next : next
        // A ready question may have acquired a clarification while ASR or the room was busy.
        const decision =
          state === 'ready'
            ? await options.classify(context, controller.signal, next)
            : await options.classify(combined, controller.signal)
        if (controller.signal.aborted) return
        if (decision === 'separate') {
          state = 'separate'
          continue
        }
        turns.shift()
        if (combined.length > 8000 && decision !== 'ignore')
          throw new Error('Вопрос длиннее 8000 символов. Сократите черновик.')
        if (decision === 'ignore') options.consume(combined)
        context = decision === 'ignore' ? '' : combined
        state = decision === 'answer' ? 'ready' : 'listening'
      }
    } catch (error) {
      if (!controller.signal.aborted) {
        stop()
        options.fail(error)
      }
    } finally {
      working = false
    }
  }

  return {
    append(text: string) {
      fragment = fragment ? fragment + ' ' + text : text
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
