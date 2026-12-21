import { onMounted, onUnmounted, ref } from 'vue'

export interface WindowGeometry {
  screenWidth: number
  screenHeight: number
  availLeft: number
  availTop: number
  windowX: number
  windowY: number
  outerWidth: number
  outerHeight: number
  innerWidth: number
  innerHeight: number
  visible: boolean
}

export interface ColorProbe {
  viewportX: number
  viewportY: number
  rgb: [number, number, number]
}

export interface PixelRect {
  x: number
  y: number
  width: number
  height: number
}

export type SelfExclusion =
  | { kind: 'keep' | 'exclude'; crop: PixelRect; mask: PixelRect | null }
  | { kind: 'covered' }

export function parseCssRgb(color: string): [number, number, number] | null {
  const match = color.match(/rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)/i)
  if (!match) return null
  return [Number(match[1]), Number(match[2]), Number(match[3])]
}

function colorMatches(
  actual: [number, number, number] | null,
  expected: [number, number, number],
  tolerance = 44,
): boolean {
  if (!actual) return false
  return (
    Math.abs(actual[0] - expected[0]) <= tolerance &&
    Math.abs(actual[1] - expected[1]) <= tolerance &&
    Math.abs(actual[2] - expected[2]) <= tolerance
  )
}

export function computeSelfExclusion(
  videoWidth: number,
  videoHeight: number,
  geom: WindowGeometry,
  probes: ColorProbe[],
  readPixel: (x: number, y: number) => [number, number, number] | null,
): SelfExclusion {
  const full: PixelRect = { x: 0, y: 0, width: videoWidth, height: videoHeight }
  if (
    !geom.visible ||
    videoWidth <= 0 ||
    videoHeight <= 0 ||
    geom.screenWidth <= 0 ||
    geom.screenHeight <= 0
  ) {
    return { kind: 'keep', crop: full, mask: null }
  }

  const originX = geom.availLeft
  // На основном мониторе macOS верхнее меню сдвигает availTop на 25–44 px при физическом начале экрана 0.
  const originY = Math.abs(geom.availTop) <= 64 ? 0 : geom.availTop
  const scaleX = videoWidth / geom.screenWidth
  const scaleY = videoHeight / geom.screenHeight

  const relLeft = geom.windowX - originX
  const relTop = geom.windowY - originY
  const winX = Math.max(0, Math.min(videoWidth, Math.round(relLeft * scaleX)))
  const winY = Math.max(0, Math.min(videoHeight, Math.round(relTop * scaleY)))
  const winRight = Math.max(
    0,
    Math.min(videoWidth, Math.round((relLeft + geom.outerWidth) * scaleX)),
  )
  const winBottom = Math.max(
    0,
    Math.min(videoHeight, Math.round((relTop + geom.outerHeight) * scaleY)),
  )
  const winW = winRight - winX
  const winH = winBottom - winY

  if (winW < 40 || winH < 40) {
    return { kind: 'keep', crop: full, mask: null }
  }

  const borderX = Math.max(0, (geom.outerWidth - geom.innerWidth) / 2)
  const chromeTop = Math.max(0, geom.outerHeight - geom.innerHeight - borderX)

  let inBoundsProbes = 0
  let matchedProbes = 0
  for (const probe of probes) {
    const px = Math.round((relLeft + borderX + probe.viewportX) * scaleX)
    const py = Math.round((relTop + chromeTop + probe.viewportY) * scaleY)
    if (px < 0 || px >= videoWidth || py < 0 || py >= videoHeight) continue
    inBoundsProbes++
    const offsets = [0, -6, 6, -12, 12]
    const hit = offsets.some((dy) => {
      const sy = Math.max(0, Math.min(videoHeight - 1, py + dy))
      return colorMatches(readPixel(px, sy), probe.rgb)
    })
    if (hit) matchedProbes++
  }

  if (!inBoundsProbes || matchedProbes < Math.min(2, inBoundsProbes)) {
    return { kind: 'keep', crop: full, mask: null }
  }

  if ((winW * winH) / (videoWidth * videoHeight) >= 0.85) {
    return { kind: 'covered' }
  }

  // Если помощник пристыкован колонкой сбоку, отрезаем его полосу целиком.
  if (winH >= videoHeight * 0.68) {
    if (videoWidth - winRight <= videoWidth * 0.07 && winX >= videoWidth * 0.3) {
      return {
        kind: 'exclude',
        crop: { x: 0, y: 0, width: winX, height: videoHeight },
        mask: null,
      }
    }
    if (winX <= videoWidth * 0.07 && winRight <= videoWidth * 0.7) {
      return {
        kind: 'exclude',
        crop: {
          x: winRight,
          y: 0,
          width: videoWidth - winRight,
          height: videoHeight,
        },
        mask: null,
      }
    }
  }

  // Если помощник пристыкован полосой сверху или снизу.
  if (winW >= videoWidth * 0.68) {
    if (
      videoHeight - winBottom <= videoHeight * 0.08 &&
      winY >= videoHeight * 0.35
    ) {
      return {
        kind: 'exclude',
        crop: { x: 0, y: 0, width: videoWidth, height: winY },
        mask: null,
      }
    }
    if (winY <= videoHeight * 0.08 && winBottom <= videoHeight * 0.65) {
      return {
        kind: 'exclude',
        crop: {
          x: 0,
          y: winBottom,
          width: videoWidth,
          height: videoHeight - winBottom,
        },
        mask: null,
      }
    }
  }

  // Плавающее окно: закрашиваем только его прямоугольник, сохраняя контент вокруг и над ним.
  return {
    kind: 'exclude',
    crop: full,
    mask: { x: winX, y: winY, width: winW, height: winH },
  }
}

function collectDomProbes(selectors: string[]): ColorProbe[] {
  const probes: ColorProbe[] = []
  for (const selector of selectors) {
    const el = document.querySelector<HTMLElement>(selector)
    if (!el) continue
    const rect = el.getBoundingClientRect()
    if (rect.width < 12 || rect.height < 12) continue
    const rgb = parseCssRgb(window.getComputedStyle(el).backgroundColor)
    if (!rgb) continue
    probes.push({
      viewportX: rect.left + rect.width / 2,
      viewportY: rect.top + rect.height / 2,
      rgb,
    })
  }
  return probes
}

function readWindowGeometry(): WindowGeometry {
  const scr = window.screen as Screen & { availLeft?: number; availTop?: number }
  return {
    screenWidth: scr.width,
    screenHeight: scr.height,
    availLeft: typeof scr.availLeft === 'number' ? scr.availLeft : 0,
    availTop: typeof scr.availTop === 'number' ? scr.availTop : 0,
    windowX: window.screenX,
    windowY: window.screenY,
    outerWidth: window.outerWidth,
    outerHeight: window.outerHeight,
    innerWidth: window.innerWidth,
    innerHeight: window.innerHeight,
    visible: document.visibilityState === 'visible',
  }
}

function isFrameNonBlack(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
): boolean {
  const stepX = Math.max(1, Math.floor(width / 8))
  const stepY = Math.max(1, Math.floor(height / 6))
  for (let y = Math.floor(stepY / 2); y < height; y += stepY) {
    for (let x = Math.floor(stepX / 2); x < width; x += stepX) {
      const pixel = ctx.getImageData(x, y, 1, 1).data
      if (pixel[0]! > 6 || pixel[1]! > 6 || pixel[2]! > 6) return true
    }
  }
  return false
}

async function waitForFreshFrame(video: HTMLVideoElement): Promise<void> {
  const withCallback = video as HTMLVideoElement & {
    requestVideoFrameCallback?: (cb: () => void) => number
  }
  if (typeof withCallback.requestVideoFrameCallback === 'function') {
    await Promise.race([
      new Promise<void>((resolve) =>
        withCallback.requestVideoFrameCallback!(() => resolve()),
      ),
      new Promise<void>((resolve) => window.setTimeout(resolve, 260)),
    ])
    return
  }
  await new Promise<void>((resolve) => window.setTimeout(resolve, 140))
}

const MAX_OUTPUT_EDGE = 1600

export function useScreenCapture(probeSelectors: string[]) {
  const capturing = ref(false)
  let screenStream: MediaStream | undefined

  function releaseStream() {
    const current = screenStream
    screenStream = undefined
    for (const track of current?.getTracks() ?? []) {
      track.removeEventListener('ended', releaseStream)
      track.stop()
    }
  }

  async function ensureMonitorStream(): Promise<MediaStreamTrack> {
    const existing = screenStream
      ?.getVideoTracks()
      .find((track) => track.readyState === 'live')
    if (existing) return existing
    releaseStream()

    if (!navigator.mediaDevices?.getDisplayMedia) {
      throw new Error('Этот браузер не поддерживает захват экрана.')
    }

    let stream: MediaStream
    try {
      stream = await navigator.mediaDevices.getDisplayMedia({
        video: {
          displaySurface: 'monitor',
          width: { ideal: 2560, max: 3840 },
          height: { ideal: 1600, max: 2160 },
          frameRate: { ideal: 5, max: 10 },
        },
        audio: false,
        monitorTypeSurfaces: 'include',
      } as DisplayMediaStreamOptions)
    } catch (reason) {
      if (reason instanceof Error && reason.name === 'NotAllowedError') {
        throw new Error('Доступ к экрану не выдан. Выберите «Весь экран».')
      }
      throw new Error('Не удалось захватить экран.')
    }

    const track = stream
      .getVideoTracks()
      .find((item) => item.readyState === 'live')
    if (!track) {
      stream.getTracks().forEach((item) => item.stop())
      throw new Error('Источник не передал изображение экрана.')
    }

    const surface = (
      track.getSettings() as MediaTrackSettings & { displaySurface?: string }
    ).displaySurface
    if (surface && surface !== 'monitor') {
      stream.getTracks().forEach((item) => item.stop())
      throw new Error(
        'Выберите вкладку «Весь экран», а не отдельное окно или вкладку браузера.',
      )
    }

    track.enabled = false
    track.addEventListener('ended', releaseStream)
    screenStream = stream
    return track
  }

  async function captureWorkspaceBlob(): Promise<Blob> {
    capturing.value = true
    let track: MediaStreamTrack | undefined
    const video = document.createElement('video')
    video.muted = true
    video.playsInline = true
    try {
      track = await ensureMonitorStream()
      const probes = collectDomProbes(probeSelectors)
      const geom = readWindowGeometry()

      track.enabled = true
      video.srcObject = new MediaStream([track])
      await video.play()

      const sourceCanvas = document.createElement('canvas')
      const sourceCtx = sourceCanvas.getContext('2d', {
        willReadFrequently: true,
      })
      if (!sourceCtx) throw new Error('Не удалось подготовить кадр экрана.')

      // Дожидаемся первого непустого живого кадра после включения трека.
      let ready = false
      for (let attempt = 0; attempt < 4; attempt++) {
        await waitForFreshFrame(video)
        if (video.videoWidth > 0 && video.videoHeight > 0) {
          sourceCanvas.width = video.videoWidth
          sourceCanvas.height = video.videoHeight
          sourceCtx.drawImage(video, 0, 0)
          if (
            isFrameNonBlack(
              sourceCtx,
              sourceCanvas.width,
              sourceCanvas.height,
            )
          ) {
            ready = true
            break
          }
        }
      }
      if (!ready || !sourceCanvas.width || !sourceCanvas.height) {
        throw new Error('Не удалось получить актуальный кадр экрана.')
      }

      const exclusion = computeSelfExclusion(
        sourceCanvas.width,
        sourceCanvas.height,
        geom,
        probes,
        (x, y) => {
          const d = sourceCtx.getImageData(x, y, 1, 1).data
          return [d[0]!, d[1]!, d[2]!]
        },
      )

      if (exclusion.kind === 'covered') {
        throw new Error(
          'Окно помощника занимает почти весь экран — расположите его сбоку рядом с рабочим окном.',
        )
      }

      if (exclusion.mask) {
        sourceCtx.fillStyle = '#111214'
        sourceCtx.fillRect(
          exclusion.mask.x,
          exclusion.mask.y,
          exclusion.mask.width,
          exclusion.mask.height,
        )
      }

      const { crop } = exclusion
      const scale = Math.min(
        1,
        MAX_OUTPUT_EDGE / Math.max(crop.width, crop.height),
      )
      const outCanvas = document.createElement('canvas')
      outCanvas.width = Math.max(1, Math.round(crop.width * scale))
      outCanvas.height = Math.max(1, Math.round(crop.height * scale))
      const outCtx = outCanvas.getContext('2d')
      if (!outCtx) throw new Error('Не удалось сжать кадр экрана.')
      outCtx.drawImage(
        sourceCanvas,
        crop.x,
        crop.y,
        crop.width,
        crop.height,
        0,
        0,
        outCanvas.width,
        outCanvas.height,
      )

      const blob = await new Promise<Blob | null>((resolve) =>
        outCanvas.toBlob(resolve, 'image/webp', 0.84),
      )
      if (!blob) throw new Error('Не удалось закодировать снимок экрана.')
      return blob
    } finally {
      if (track && track.readyState === 'live') track.enabled = false
      video.pause()
      video.srcObject = null
      capturing.value = false
    }
  }

  onMounted(() => window.addEventListener('pagehide', releaseStream))
  onUnmounted(() => {
    window.removeEventListener('pagehide', releaseStream)
    releaseStream()
  })

  return {
    capturing,
    captureWorkspaceBlob,
    releaseStream,
  }
}
