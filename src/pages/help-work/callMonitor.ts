export type WorkSpeaker = 'colleagues' | 'me'

export interface SpeechPreview {
  speaker: WorkSpeaker
  text: string
}

interface QueuedTurn {
  speaker: WorkSpeaker
  text: string
}

const SENTENCE_FLUSH_CHARS = 240
const MAX_FLUSH_CHARS = 400
const MAX_TURN_CHARS = 3000
const MAX_QUEUE_ITEMS = 10

export function trimTurnBuffer(text: string, limit = MAX_TURN_CHARS): string {
  const clean = text.trim()
  if (clean.length <= limit) return clean
  const tail = clean.slice(-limit)
  const sentence = tail.search(/(?<=[.?!…]\s)\S/u)
  if (sentence > 0 && sentence < limit / 2) return tail.slice(sentence)
  const word = tail.indexOf(' ')
  return word > 0 && word < 200 ? tail.slice(word + 1) : tail
}

export function createCallMonitor(options: {
  sendTurn: (
    speaker: WorkSpeaker,
    text: string,
    signal: AbortSignal,
  ) => Promise<void>
  onPreview?: (preview: SpeechPreview | null) => void
  onBusyChange?: (busy: boolean) => void
  onError?: (error: unknown) => void
}) {
  const fragments: Record<WorkSpeaker, string> = { colleagues: '', me: '' }
  const queue: QueuedTurn[] = []
  let worker: AbortController | undefined
  let activeDrain: Promise<void> | undefined
  let stopped = false

  function enqueue(speaker: WorkSpeaker, raw: string) {
    const text = trimTurnBuffer(raw)
    if (!text) return
    const last = queue[queue.length - 1]
    if (last && last.speaker === speaker) {
      last.text = trimTurnBuffer(last.text + ' ' + text)
      return
    }
    if (queue.length >= MAX_QUEUE_ITEMS) queue.shift()
    queue.push({ speaker, text })
  }

  function drain(): Promise<void> {
    if (activeDrain) return activeDrain
    if (stopped || !queue.length) return Promise.resolve()
    const current = new AbortController()
    worker = current
    options.onBusyChange?.(true)
    activeDrain = (async () => {
      try {
        while (!current.signal.aborted && queue.length) {
          const item = queue.shift()!
          try {
            await options.sendTurn(item.speaker, item.text, current.signal)
          } catch (error) {
            if (current.signal.aborted) return
            options.onError?.(error)
          }
        }
      } finally {
        if (worker === current) {
          worker = undefined
          activeDrain = undefined
          options.onBusyChange?.(false)
        }
      }
    })()
    return activeDrain
  }

  function flushSpeaker(speaker: WorkSpeaker) {
    if (stopped || !fragments[speaker]) return
    enqueue(speaker, fragments[speaker])
    fragments[speaker] = ''
    void drain()
  }

  return {
    append(speaker: WorkSpeaker, text: string) {
      const clean = text.trim()
      if (stopped || !clean) return
      fragments[speaker] = trimTurnBuffer(
        fragments[speaker] ? fragments[speaker] + ' ' + clean : clean,
      )
      options.onPreview?.({ speaker, text: fragments[speaker] })
      if (
        fragments[speaker].length >= MAX_FLUSH_CHARS ||
        (fragments[speaker].length >= SENTENCE_FLUSH_CHARS &&
          /[.?!…]["»)]*$/u.test(fragments[speaker]))
      ) {
        flushSpeaker(speaker)
      }
    },
    onPause(speaker: WorkSpeaker) {
      flushSpeaker(speaker)
    },
    async flushNow() {
      if (stopped) return
      if (fragments.colleagues) {
        enqueue('colleagues', fragments.colleagues)
        fragments.colleagues = ''
      }
      if (fragments.me) {
        enqueue('me', fragments.me)
        fragments.me = ''
      }
      await drain()
    },
    clear() {
      worker?.abort()
      worker = undefined
      activeDrain = undefined
      queue.length = 0
      fragments.colleagues = ''
      fragments.me = ''
      options.onBusyChange?.(false)
      options.onPreview?.(null)
    },
    stop() {
      stopped = true
      worker?.abort()
      worker = undefined
      activeDrain = undefined
      queue.length = 0
      fragments.colleagues = ''
      fragments.me = ''
      options.onBusyChange?.(false)
    },
  }
}
