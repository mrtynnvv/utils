<template>
  <div v-if="phase !== 'watching'" class="broadcast-actions">
    <button
      class="broadcast-button"
      :class="{ live: phase === 'live' }"
      type="button"
      :disabled="!connected && phase === 'idle'"
      :aria-busy="phase === 'starting'"
      :title="
        phase === 'idle'
          ? 'Передавать экран, звук компьютера и микрофон'
          : undefined
      "
      @click="phase === 'idle' ? emit('start') : emit('stop')"
    >
      <svg
        width="20"
        height="20"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="1.7"
        stroke-linecap="round"
        stroke-linejoin="round"
        aria-hidden="true"
      >
        <rect
          v-if="phase === 'live'"
          x="5"
          y="5"
          width="14"
          height="14"
          rx="2"
          fill="currentColor"
          stroke="none"
        />
        <g v-else>
          <rect x="2" y="3" width="20" height="14" rx="2" />
          <path d="M8 21h8m-4-4v4m-3-11 3-3 3 3m-3-3v7" />
        </g>
      </svg>
      {{
        phase === 'live'
          ? 'Остановить трансляцию'
          : phase === 'starting'
            ? 'Отменить запуск'
            : 'Начать трансляцию'
      }}
    </button>
    <button
      v-if="phase === 'live'"
      class="broadcast-button"
      type="button"
      :disabled="switchingScreen"
      :aria-busy="switchingScreen"
      title="Выбрать другую вкладку, окно или экран. Звук останется прежним."
      @click="emit('switchScreen')"
    >
      Сменить экран
    </button>
  </div>
  <div
    v-else
    id="sobes-broadcast-player"
    ref="player"
    class="player"
    :style="{
      '--player-height': height !== null ? height + 'px' : undefined,
      '--player-min': minHeight + 'px',
      '--player-max': available ? maxHeight + 'px' : undefined,
    }"
  >
    <video
      v-if="stream"
      ref="video"
      playsinline
      aria-label="Трансляция экрана друга"
    />
    <span v-else class="player-status" role="status">{{
      error || 'Подключение к трансляции…'
    }}</span>
    <button
      v-if="playAction"
      class="play-action"
      type="button"
      @click="resumePlayback"
    >
      {{ playAction }}
    </button>
    <button
      v-if="stream"
      class="fullscreen"
      type="button"
      :aria-label="
        fullscreen
          ? 'Выйти из полноэкранного режима'
          : 'Развернуть на весь экран'
      "
      :title="
        fullscreen
          ? 'Выйти из полноэкранного режима'
          : 'Развернуть на весь экран'
      "
      @click="toggleFullscreen"
    >
      <svg
        width="18"
        height="18"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="1.8"
        stroke-linecap="round"
        stroke-linejoin="round"
        aria-hidden="true"
      >
        <path v-if="fullscreen" d="M4 8h4V4m8 0v4h4M4 16h4v4m8 0v-4h4" />
        <path v-else d="M4 9V4h5m6 0h5v5M4 15v5h5m6 0h5v-5" />
      </svg>
    </button>
  </div>
  <div
    v-if="phase === 'watching' && !fullscreen"
    class="player-divider"
    role="separator"
    tabindex="0"
    aria-label="Высота трансляции"
    aria-controls="sobes-broadcast-player"
    aria-orientation="horizontal"
    :aria-valuemin="minHeight"
    :aria-valuemax="maxHeight"
    :aria-valuenow="actualHeight"
    :aria-valuetext="actualHeight + ' пикс.'"
    title="Изменить высоту трансляции"
    @pointerdown="startResize"
    @pointermove="resize"
    @lostpointercapture="finishResize"
    @keydown="resizeByKey"
  />
  <p
    v-if="(error && (phase !== 'watching' || stream)) || playerError"
    role="alert"
    class="error"
  >
    {{ playerError || error }}
  </p>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'

import type { BroadcastPhase } from './useRoomBroadcast'

const props = defineProps<{
  phase: BroadcastPhase
  stream: MediaStream | null
  connected: boolean
  switchingScreen: boolean
  error: string
}>()
const emit = defineEmits<{ start: []; stop: []; switchScreen: [] }>()
const player = ref<HTMLElement | null>(null)
const video = ref<HTMLVideoElement | null>(null)
const fullscreen = ref(false)
const playAction = ref('')
const playerError = ref('')
const heightKey = 'help-sobes.broadcast-height'
const savedHeight = Number(localStorage.getItem(heightKey))
const height = ref(
  Number.isFinite(savedHeight) && savedHeight > 0 ? savedHeight : null,
)
const available = ref(0)
const actualHeight = ref(0)
const minHeight = computed(() => Math.min(48, Math.floor(available.value / 2)))
const maxHeight = computed(() => available.value - minHeight.value)
const clampHeight = (value: number) =>
  Math.max(minHeight.value, Math.min(maxHeight.value, Math.round(value)))
let drag: { id: number; offset: number } | undefined

watch(
  player,
  (element, _, onCleanup) => {
    drag = undefined
    if (!element) return
    const log =
      element.parentElement?.querySelector<HTMLElement>('[role="log"]')
    if (!log) return
    // The player and message list share the space left by the header and composer.
    const measure = () => {
      if (element.matches(':fullscreen')) return
      actualHeight.value = element.offsetHeight
      available.value = actualHeight.value + log.offsetHeight
    }
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    observer.observe(log)
    measure()
    onCleanup(() => observer.disconnect())
  },
  { flush: 'post' },
)

function startResize(event: PointerEvent) {
  if (!event.isPrimary || event.button !== 0 || !player.value) return
  const handle = event.currentTarget as HTMLElement
  event.preventDefault()
  handle.focus({ preventScroll: true })
  handle.setPointerCapture(event.pointerId)
  drag = {
    id: event.pointerId,
    offset: event.clientY - player.value.offsetHeight,
  }
}

function resize(event: PointerEvent) {
  if (drag?.id === event.pointerId)
    height.value = clampHeight(event.clientY - drag.offset)
}

function finishResize(event: PointerEvent) {
  if (drag?.id !== event.pointerId) return
  drag = undefined
  if (height.value !== null)
    localStorage.setItem(heightKey, String(height.value))
}

function resizeByKey(event: KeyboardEvent) {
  if (!player.value) return
  const sizes: Record<string, number> = {
    ArrowUp: player.value.offsetHeight - 16,
    ArrowDown: player.value.offsetHeight + 16,
    Home: minHeight.value,
    End: maxHeight.value,
  }
  const next = sizes[event.key]
  if (next === undefined) return
  event.preventDefault()
  height.value = clampHeight(next)
  localStorage.setItem(heightKey, String(height.value))
}

watch(
  [video, () => props.stream],
  ([element, stream], _, onCleanup) => {
    playAction.value = ''
    playerError.value = ''
    if (!element || !stream) return
    element.muted = false
    element.srcObject = stream
    onCleanup(() => {
      element.srcObject = null
    })
    void element.play().catch(async (cause: unknown) => {
      if (element.srcObject !== stream) return
      if (cause instanceof DOMException && cause.name === 'NotAllowedError') {
        // Chrome can show the live screen immediately while awaiting a gesture for audio.
        element.muted = true
        playAction.value = 'Включить звук'
        try {
          await element.play()
          return
        } catch {
          if (element.srcObject !== stream) return
        }
      }
      playAction.value = 'Воспроизвести трансляцию'
    })
  },
  { flush: 'post' },
)

async function resumePlayback() {
  const element = video.value
  if (!element) return
  const stream = element.srcObject
  element.muted = false
  try {
    await element.play()
    if (element.srcObject === stream) {
      playAction.value = ''
      playerError.value = ''
    }
  } catch {
    if (element.srcObject === stream)
      playerError.value = 'Не удалось воспроизвести трансляцию.'
  }
}

function onFullscreenChange() {
  fullscreen.value =
    !!player.value && document.fullscreenElement === player.value
}

async function toggleFullscreen() {
  const element = video.value as
    | (HTMLVideoElement & { webkitEnterFullscreen?: () => void })
    | null
  if (!element || !player.value) return
  try {
    if (fullscreen.value) await document.exitFullscreen()
    else if (document.fullscreenEnabled) await player.value.requestFullscreen()
    else if (element.webkitEnterFullscreen) element.webkitEnterFullscreen()
    else playerError.value = 'Полноэкранный режим недоступен в этом браузере.'
  } catch {
    playerError.value = 'Не удалось открыть трансляцию на весь экран.'
  }
}

onMounted(() =>
  document.addEventListener('fullscreenchange', onFullscreenChange),
)
onUnmounted(() =>
  document.removeEventListener('fullscreenchange', onFullscreenChange),
)
</script>

<style scoped lang="scss">
@use "./variables" as *;

.broadcast-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
}

.broadcast-button {
  align-items: center;
  background: var(--room-raised);
  border: 1px solid var(--room-field-border);
  border-radius: 8px;
  color: var(--room-text);
  cursor: pointer;
  display: flex;
  flex: 1 1 auto;
  font-size: $size-main;
  font-weight: $weight-title;
  gap: 8px;
  justify-content: center;
  min-height: 42px;
  padding: 5px 8px;

  svg {
    flex: none;
  }

  &.live {
    background: var(--room-online);
    border-color: var(--room-online);
    color: var(--room-on-accent);
  }

  &:hover:not(:disabled) {
    border-color: var(--room-accent);
  }

  &:disabled {
    cursor: default;
    opacity: 0.6;
  }
}

.player {
  align-items: center;
  aspect-ratio: 16 / 9;
  background: #101113;
  border: 1px solid var(--room-line);
  border-radius: 8px;
  color: #fff;
  display: flex;
  flex: 0 1 auto;
  height: var(--player-height, auto);
  justify-content: center;
  max-height: min(var(--player-max, 100%), var(--player-height, 42%));
  min-height: var(--player-min, 0);
  overflow: hidden;
  position: relative;
  width: 100%;

  &:fullscreen {
    border: 0;
    border-radius: 0;
    height: 100%;
    max-height: none;
  }

  video {
    height: 100%;
    inset: 0;
    object-fit: contain;
    position: absolute;
    width: 100%;
  }

  button {
    align-items: center;
    background: rgb(20 21 23 / 88%);
    border: 1px solid rgb(255 255 255 / 45%);
    border-radius: 6px;
    color: white;
    cursor: pointer;
    display: flex;
    justify-content: center;
    min-height: 32px;
    position: absolute;
  }
}

.player-divider {
  cursor: row-resize;
  display: grid;
  flex: 0 0 10px;
  place-items: center;
  touch-action: none;
  user-select: none;

  &::after {
    background: var(--room-field-border);
    border-radius: 2px;
    content: '';
    height: 3px;
    width: min(40px, 100%);
  }

  &:hover::after,
  &:focus-visible::after,
  &:active::after {
    background: var(--room-accent);
  }

  &:focus-visible {
    outline: 2px solid var(--room-accent);
    outline-offset: -2px;
  }

  @media (pointer: coarse) {
    flex-basis: 24px;
  }
}

.player-status {
  font-size: $size-comment;
  padding: 6px;
}

.fullscreen {
  inset-inline-end: 5px;
  bottom: 5px;
  width: 32px;
}

.play-action {
  font-size: $size-comment;
  padding-inline: 8px;
}

.error {
  color: var(--room-error);
  font-size: $size-comment;
}
</style>
