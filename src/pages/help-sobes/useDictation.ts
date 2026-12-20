import { computed, onMounted, onUnmounted, ref, watch } from 'vue'

import recorderUrl from './dictation.worklet.js?url&no-inline'
import { useRoomDisplaySources } from './useBroadcastMedia'

export type Transcribe = (audio: Blob, signal: AbortSignal) => Promise<string>

function encodeWav(samples: Float32Array, sourceRate: number) {
  const rate = Math.min(16000, sourceRate)
  const ratio = sourceRate / rate
  const length = Math.floor(samples.length / ratio)
  const buffer = new ArrayBuffer(44 + length * 2)
  const view = new DataView(buffer)
  function label(offset: number, value: string) {
    for (let i = 0; i < value.length; i++)
      view.setUint8(offset + i, value.charCodeAt(i))
  }
  label(0, 'RIFF')
  view.setUint32(4, buffer.byteLength - 8, true)
  label(8, 'WAVE')
  label(12, 'fmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, 1, true)
  view.setUint32(24, rate, true)
  view.setUint32(28, rate * 2, true)
  view.setUint16(32, 2, true)
  view.setUint16(34, 16, true)
  label(36, 'data')
  view.setUint32(40, length * 2, true)
  let start = 0
  const downsampled = new Float32Array(length)
  let peak = 0
  for (let i = 0; i < length; i++) {
    const end = Math.floor((i + 1) * ratio)
    let sum = 0
    for (let j = start; j < end; j++) sum += samples[j]!
    const sample = sum / (end - start)
    downsampled[i] = sample
    const abs = Math.abs(sample)
    if (abs > peak) peak = abs
    start = end
  }
  const gain = peak >= 0.012 && peak < 0.45 ? Math.min(6, 0.55 / peak) : 1
  for (let i = 0; i < length; i++) {
    const value = Math.max(-1, Math.min(1, downsampled[i]! * gain))
    view.setInt16(44 + i * 2, value * (value < 0 ? 32768 : 32767), true)
  }
  return new Blob([buffer], { type: 'audio/wav' })
}

type Session = {
  context: AudioContext
  controller: AbortController
  stream?: MediaStream
  recorder?: AudioWorkletNode
  queue: Promise<void>
  stopped: () => void
  flushed: Promise<void>
  finish?: Promise<boolean>
}

export function useDictation(
  transcribe: Transcribe,
  append: (text: string) => void,
  source: 'microphone' | 'display' = 'microphone',
  boundaries?: { onActivity: (speaking: boolean) => void; onPause: () => void },
) {
  const display = source === 'display'
  const phase = ref<
    'idle' | 'selecting' | 'starting' | 'recording' | 'finishing'
  >('idle')
  const error = ref('')
  const roomSources = display ? useRoomDisplaySources() : undefined
  const displayReady = computed(
    () => !!(roomSources?.dictation.value || roomSources?.broadcast.value),
  )
  let selection: AbortController | undefined
  let session: Session | undefined

  if (roomSources)
    watch(roomSources.dictation, (stream) => {
      if (!stream && (phase.value === 'starting' || phase.value === 'recording')) {
        error.value = 'Передача звука завершена.'
        void finish()
      }
    })

  async function selectDisplay() {
    if (!roomSources || phase.value !== 'idle') return
    error.value = ''
    if (
      !navigator.mediaDevices?.getDisplayMedia ||
      !window.AudioContext ||
      !window.AudioWorkletNode
    ) {
      error.value =
        'Этот браузер не поддерживает захват звука вкладки или экрана.'
      return
    }
    const request = new AbortController()
    selection = request
    phase.value = 'selecting'
    try {
      const ready = await roomSources.select(request.signal)
      if (selection !== request) return
      if (!ready) {
        error.value =
          'Источник не передал звук. Выберите вкладку или экран и включите в окне выбора передачу аудио.'
        return
      }
      return true
    } catch (reason) {
      if (selection !== request) return
      error.value =
        reason instanceof Error && reason.name === 'NotAllowedError'
          ? 'Передача звука не разрешена. Выберите источник и подтвердите доступ в браузере.'
          : 'Не удалось получить звук. Проверьте разрешение на запись экрана и звука или выберите вкладку со звуком.'
    } finally {
      if (selection === request) {
        selection = undefined
        phase.value = 'idle'
      }
    }
  }

  function stopInput(current: Session) {
    for (const track of current.stream?.getTracks() ?? []) {
      track.stop()
    }
  }

  function release(current: Session) {
    stopInput(current)
    current.recorder?.disconnect()
    current.recorder?.port.close()
    if (current.context.state !== 'closed')
      void current.context.close().catch(() => {})
  }

  function cancel() {
    if (selection) {
      selection.abort()
      selection = undefined
      phase.value = 'idle'
    }
    const current = session
    if (!current) return
    session = undefined
    phase.value = 'idle'
    current.controller.abort()
    current.stopped()
    release(current)
  }

  function fail(current: Session, reason: unknown) {
    if (session !== current) return
    error.value =
      reason instanceof Error ? reason.message : 'Не удалось распознать речь.'
    cancel()
  }

  async function start() {
    if (phase.value !== 'idle' || (display && !displayReady.value)) return
    error.value = ''
    if (
      (!display && !navigator.mediaDevices?.getUserMedia) ||
      !window.AudioContext ||
      !window.AudioWorkletNode
    ) {
      error.value = 'Диктовка недоступна в этом браузере.'
      return
    }
    let context: AudioContext
    try {
      context = new AudioContext()
    } catch {
      error.value = 'Не удалось запустить запись звука.'
      return
    }
    let stopped!: () => void
    const flushed = new Promise<void>((resolve) => {
      stopped = resolve
    })
    const current: Session = {
      context,
      controller: new AbortController(),
      queue: Promise.resolve(),
      stopped,
      flushed,
    }
    session = current
    phase.value = 'starting'
    try {
      // Each recorder owns its audio track and can stop independently.
      const capture = roomSources
        ? Promise.resolve(roomSources.cloneAudio())
        : navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1 } })
      const [stream] = await Promise.all([
        capture.then((stream) => {
          if (session === current) {
            current.stream = stream
          } else stream.getTracks().forEach((track) => track.stop())
          return stream
        }),
        context.resume(),
        context.audioWorklet.addModule(recorderUrl),
      ])
      if (session !== current) return
      const audioTrack = stream
        .getAudioTracks()
        .find((track) => track.readyState === 'live')
      if (!audioTrack) {
        fail(
          current,
          new Error(
            display
              ? 'Передача звука завершена. Выберите источник ещё раз.'
              : 'Микрофон не найден.',
          ),
        )
        return
      }
      const recorder = new AudioWorkletNode(context, 'sobes-dictation', {
        numberOfOutputs: 0,
        channelCount: 1,
        channelCountMode: 'explicit',
        processorOptions: { detectPauses: !!boundaries },
      })
      current.recorder = recorder
      recorder.port.onmessage = ({
        data,
      }: MessageEvent<Float32Array | 'speech' | 'pause' | 'stopped'>) => {
        if (session !== current) return
        if (typeof data === 'string') {
          if (data === 'stopped') current.stopped()
          else if (boundaries && phase.value === 'recording') {
            boundaries.onActivity(data === 'speech')
            if (data === 'pause') {
              // Report this boundary after its transcript, without blocking subsequent audio.
              void current.queue.then(() => {
                if (session === current && phase.value === 'recording')
                  boundaries.onPause()
              })
            }
          }
          return
        }
        const audio = encodeWav(data, context.sampleRate)
        current.queue = current.queue
          .then(async () => {
            if (session !== current) return
            const text = (
              await transcribe(audio, current.controller.signal)
            ).trim()
            if (session === current && text) append(text)
          })
          .catch((reason) => fail(current, reason))
      }
      recorder.onprocessorerror = () =>
        fail(
          current,
          new Error('Запись прервалась. Запустите распознавание ещё раз.'),
        )
      if (!display) {
        audioTrack.addEventListener(
          'ended',
          () => {
            if (session !== current || phase.value !== 'recording') return
            error.value = 'Микрофон отключён.'
            void finish()
          },
          { once: true },
        )
      }
      context
        .createMediaStreamSource(new MediaStream([audioTrack]))
        .connect(recorder)
      audioTrack.enabled = true
      phase.value = 'recording'
    } catch (reason) {
      const name = reason instanceof Error ? reason.name : ''
      let message: string
      if (display) {
        message = 'Не удалось запустить распознавание звука компьютера.'
      } else {
        message =
          name === 'NotAllowedError'
            ? 'Разрешите доступ к микрофону в браузере.'
            : name === 'NotFoundError'
              ? 'Микрофон не найден.'
              : 'Не удалось включить микрофон.'
      }
      fail(current, new Error(message))
    }
  }

  async function finish(): Promise<boolean> {
    const current = session
    if (!current?.recorder) {
      cancel()
      return true
    }
    if (current.finish) return current.finish
    phase.value = 'finishing'
    current.recorder.port.postMessage('stop')
    stopInput(current)
    current.finish = (async () => {
      const timeout = window.setTimeout(
        () => fail(current, new Error('Не удалось завершить запись звука.')),
        2500,
      )
      await current.flushed
      window.clearTimeout(timeout)
      if (session !== current) return false
      release(current)
      await current.queue
      if (session !== current) return false
      session = undefined
      phase.value = 'idle'
      return true
    })()
    return current.finish
  }

  onMounted(() => window.addEventListener('pagehide', cancel))
  onUnmounted(() => {
    window.removeEventListener('pagehide', cancel)
    cancel()
  })
  return {
    phase,
    error,
    displayReady,
    selectDisplay,
    start,
    finish,
    cancel,
  }
}
