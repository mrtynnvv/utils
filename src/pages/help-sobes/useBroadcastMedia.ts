import {
  inject,
  onMounted,
  onUnmounted,
  provide,
  shallowRef,
  type InjectionKey,
} from 'vue'

const roomSources: InjectionKey<ReturnType<typeof createDisplaySources>> =
  Symbol('room-display-sources')

export function useRoomDisplaySources() {
  return inject(roomSources, undefined) ?? createDisplaySources()
}

const displayAudioOptions = {
  audio: { channelCount: 1, suppressLocalAudioPlayback: false },
  video: { displaySurface: 'browser', frameRate: 1 },
  systemAudio: 'include',
  windowAudio: 'window',
}

const broadcastVideo = {
  displaySurface: 'browser',
  width: { ideal: 1920 },
  height: { ideal: 1080 },
  frameRate: { ideal: 15, max: 24 },
}

type Capture = {
  controller: AbortController
  tracks: Set<MediaStreamTrack>
  context: AudioContext
  stream?: MediaStream
  onEnded: (message: string) => void
}

function audioTrack(stream?: MediaStream) {
  return stream?.getAudioTracks().find((track) => track.readyState === 'live')
}

function createDisplaySources() {
  const dictation = shallowRef<MediaStream>()
  const broadcast = shallowRef<MediaStream>()
  const waiting = new Set<AbortSignal>()
  let choosing: Promise<void> | undefined

  function release() {
    const stream = dictation.value
    dictation.value = undefined
    for (const track of stream?.getTracks() ?? []) {
      track.removeEventListener('ended', release)
      track.stop()
    }
  }

  function keep(stream: MediaStream) {
    for (const track of stream.getTracks()) {
      track.enabled = false
      track.addEventListener('ended', release)
    }
    dictation.value = stream
  }

  function cloneAudio() {
    if (!dictation.value && broadcast.value) keep(broadcast.value.clone())
    const track = audioTrack(dictation.value)
    return new MediaStream(track ? [track.clone()] : [])
  }

  async function select(signal: AbortSignal) {
    if (dictation.value || broadcast.value) return true
    waiting.add(signal)
    try {
      choosing ??= navigator.mediaDevices
        .getDisplayMedia(displayAudioOptions)
        .then((stream) => {
          const wanted = [...waiting].some((request) => !request.aborted)
          if (wanted && !dictation.value && audioTrack(stream)) keep(stream)
          else stream.getTracks().forEach((track) => track.stop())
        })
        .finally(() => {
          choosing = undefined
        })
      await choosing
      return !signal.aborted && !!dictation.value
    } finally {
      waiting.delete(signal)
    }
  }

  onMounted(() => window.addEventListener('pagehide', release))
  onUnmounted(() => {
    window.removeEventListener('pagehide', release)
    release()
  })
  return { dictation, broadcast, cloneAudio, select }
}

export function provideRoomCapture() {
  const sources = createDisplaySources()
  provide(roomSources, sources)
  let active: Capture | undefined

  function close(reason: Error) {
    const current = active
    if (!current) return
    active = undefined
    sources.broadcast.value = undefined
    current.controller.abort(reason)
    for (const track of current.tracks) {
      track.onended = null
      track.stop()
    }
    void current.context.close().catch(() => {})
  }

  function stop() {
    close(new DOMException('Трансляция остановлена.', 'AbortError'))
  }

  function monitor(current: Capture, track: MediaStreamTrack, message: string) {
    if (track.readyState === 'ended') throw new Error(message)
    track.onended = () => {
      if (active !== current) return
      close(new Error(message))
      if (current.stream) current.onEnded(message)
    }
  }

  function prepareVideo(current: Capture, track: MediaStreamTrack) {
    monitor(current, track, 'Показ экрана завершён.')
    track.contentHint = 'detail'
  }

  async function switchScreen(): Promise<MediaStreamTrack | null> {
    const current = active
    const stream = current?.stream
    const previous = stream?.getVideoTracks()[0]
    if (!current || !stream || !previous) return null

    let selection: MediaStream
    try {
      selection = await navigator.mediaDevices.getDisplayMedia({
        video: broadcastVideo,
        audio: false,
      })
    } catch (reason) {
      if (
        active !== current ||
        (reason instanceof DOMException &&
          (reason.name === 'NotAllowedError' || reason.name === 'AbortError'))
      )
        return null
      throw new Error('Не удалось захватить новый экран.')
    }
    if (active !== current || stream.getVideoTracks()[0] !== previous) {
      selection.getTracks().forEach((track) => track.stop())
      return null
    }
    const [video] = selection.getVideoTracks()
    try {
      if (!video) throw new Error('Выбранный источник не передал изображение.')
      prepareVideo(current, video)
    } catch (reason) {
      selection.getTracks().forEach((track) => track.stop())
      throw reason
    }
    current.tracks.add(video)
    stream.removeTrack(previous)
    stream.addTrack(video)
    current.tracks.delete(previous)
    previous.onended = null
    previous.stop()
    return video
  }

  async function start(
    onEnded: (message: string) => void,
  ): Promise<MediaStream> {
    if (active) throw new Error('Трансляция уже запущена.')
    if (
      !navigator.mediaDevices?.getDisplayMedia ||
      !navigator.mediaDevices.getUserMedia ||
      !window.AudioContext
    )
      throw new Error(
        'Этот браузер не поддерживает трансляцию экрана со звуком.',
      )

    let context: AudioContext
    try {
      context = new AudioContext()
    } catch {
      throw new Error('Не удалось включить звук трансляции.')
    }
    const current: Capture = {
      context,
      controller: new AbortController(),
      tracks: new Set(),
      onEnded,
    }
    active = current
    const signal = current.controller.signal
    const stopped = new Promise<never>((_, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), {
        once: true,
      })
    })
    async function acquire(
      request: Promise<MediaStream>,
      errorMessage: string,
    ) {
      let stream: MediaStream
      try {
        stream = await request
      } catch {
        throw new Error(errorMessage)
      }
      if (signal.aborted) {
        stream.getTracks().forEach((track) => track.stop())
        throw signal.reason
      }
      for (const track of stream.getTracks()) current.tracks.add(track)
      return stream
    }

    async function prepare() {
      const previousAudio = audioTrack(sources.dictation.value)
      const options = {
        ...displayAudioOptions,
        audio: previousAudio ? false : displayAudioOptions.audio,
        video: broadcastVideo,
      }
      // Start the native chooser within the button's user activation.
      const [screen] = await Promise.all([
        acquire(
          navigator.mediaDevices.getDisplayMedia(options),
          'Для трансляции выберите вкладку, окно или экран и разрешите показ.',
        ),
        context.resume(),
      ])
      signal.throwIfAborted()
      const video = screen.getVideoTracks()[0]
      if (!video) throw new Error('Выбранный источник не передал изображение.')
      prepareVideo(current, video)

      const system = previousAudio ?? audioTrack(screen)
      if (!system || system.readyState !== 'live')
        throw new Error(
          'Источник не передал звук компьютера. Включите передачу аудио при выборе экрана или выберите вкладку со звуком кнопкой динамика в чате с ИИ.',
        )
      // The broadcast owns its track independently of the room's selected source.
      const computer = system.clone()
      current.tracks.add(computer)
      computer.enabled = true
      monitor(current, computer, 'Передача звука компьютера завершена.')

      const mic = await acquire(
        navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: true, noiseSuppression: true },
        }),
        'Для трансляции нужен доступ к микрофону. Проверьте разрешение браузера.',
      )
      signal.throwIfAborted()
      const microphone = audioTrack(mic)
      if (!microphone) throw new Error('Микрофон не передал звук.')
      monitor(current, microphone, 'Микрофон отключён.')

      const mixed = context.createMediaStreamDestination()
      const mixedAudio = mixed.stream.getAudioTracks()[0]!
      current.tracks.add(mixedAudio)
      context
        .createMediaStreamSource(new MediaStream([computer]))
        .connect(mixed)
      context
        .createMediaStreamSource(new MediaStream([microphone]))
        .connect(mixed)
      if (!previousAudio) sources.broadcast.value = new MediaStream([system])
      return new MediaStream([video, mixedAudio])
    }

    try {
      const stream = await Promise.race([prepare(), stopped])
      current.stream = stream
      return stream
    } catch (reason) {
      if (active === current) stop()
      throw reason
    }
  }

  onMounted(() => window.addEventListener('pagehide', stop))
  onUnmounted(() => {
    window.removeEventListener('pagehide', stop)
    stop()
  })
  return { start, stop, switchScreen }
}
