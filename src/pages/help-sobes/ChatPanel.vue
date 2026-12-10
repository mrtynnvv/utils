<template>
  <div class="panel">
    <section :aria-labelledby="channel + '-title'" @paste="channel !== 'system' && paste($event)">
      <header>
        <h2 :id="channel + '-title'" class="t-title">{{ title }}</h2>
        <AuthorLabel
          v-if="channel === 'chat'"
          class="sender"
          name="Друг"
          :presence="presenceFor()"
        />
        <span v-if="busy" class="notice" role="status">ИИ отвечает…</span>
        <slot name="actions" />
      </header>
      <slot name="broadcast" />
      <div
        ref="log"
        class="log"
        role="log"
        aria-relevant="additions"
        :aria-labelledby="channel + '-title'"
        tabindex="0"
      >
        <div
          v-for="(message, index) in messages"
          :key="message.id"
          class="message"
          :class="{
            own: message.author === me,
            'full-answer': fullAnswers.has(message.id),
          }"
        >
          <AuthorLabel
            class="sender"
            :name="
              message.author === 'assistant'
                ? 'ИИ'
                : message.author === me
                  ? 'Я'
                  : 'Друг'
            "
            :presence="presenceFor(message.author)"
            :created-at="message.createdAt"
          />
          <template v-if="message.author === 'assistant'">
            <AssistantReply
              v-if="message.text"
              :data-selection-message="
                channel !== 'chat' ? message.id : undefined
              "
              :text="message.text"
              :incomplete="
                message.interrupted || (busy && index === messages.length - 1)
              "
            />
            <p v-if="message.interrupted" class="notice">Ответ прерван</p>
          </template>
          <p
            v-else-if="message.text"
            class="body"
            :data-selection-message="
              channel !== 'chat' ? message.id : undefined
            "
          >
            {{ message.text }}
          </p>
          <div
            v-if="message.images?.length && imageBaseUrl"
            class="message-images"
          >
            <a
              v-for="(image, position) in message.images"
              :key="image.id"
              :href="imageBaseUrl + image.id"
              target="_blank"
              rel="noopener noreferrer"
            >
              <img
                :src="imageBaseUrl + image.id"
                :alt="'Изображение ' + (position + 1) + ' в сообщении'"
                loading="lazy"
              />
            </a>
          </div>
        </div>
      </div>
      <p
        v-if="sendError || dictationError || markError"
        class="error"
        role="alert"
      >
        {{ sendError || dictationError || markError }}
      </p>
      <div
        v-if="images.length || preparing"
        class="draft-images"
        aria-label="Вложения"
      >
        <div
          v-for="(image, position) in images"
          :key="image.url"
          class="draft-image"
        >
          <img
            :src="image.url"
            :alt="'Прикреплённое изображение ' + (position + 1)"
          />
          <button
            type="button"
            :aria-label="'Убрать изображение ' + (position + 1)"
            :disabled="sending"
            @click="discard([image])"
          >
            ×
          </button>
        </div>
        <span v-if="preparing" class="notice" role="status"
          >Подготовка изображения…</span
        >
      </div>
      <AutoAnswers
        v-if="
          channel === 'system' && transcribe && classifyQuestion && sendAutomaticQuestion
        "
        :transcribe="transcribe"
        :classify-question="classifyQuestion"
        :send-automatic-question="postAutomatic"
        :connected="connected"
        :busy="busy"
        :disabled="disabled"
        :collapsed="collapsed"
        v-slot="{ text }"
      >
        <div class="message own">
          <AuthorLabel class="sender" name="Я" :presence="presenceFor(me)" />
          <p class="body">{{ text }}</p>
        </div>
      </AutoAnswers>
      <form v-if="channel !== 'system'" @submit.prevent="submit()">
        <textarea
          ref="input"
          v-model="draft"
          rows="1"
          :placeholder="placeholder"
          :aria-label="placeholder"
          @beforeinput="input && recordedDraft?.beforeEdit(input)"
          @input="input && recordedDraft?.edited(input)"
          @keydown.enter="handleEnter"
          @compositionstart="beginComposition"
          @compositionend="endComposition"
        />
        <button
          v-for="{ source, capture } in recorders"
          :key="source"
          type="button"
          class="microphone"
          :class="{ recording: capture.phase.value === 'recording' }"
          :aria-label="recordingLabel(capture)"
          :title="
            capture === speaker
              ? recordingLabel(capture) + ' (Option/Alt + X)'
              : recordingLabel(capture)
          "
          :aria-keyshortcuts="capture === speaker ? 'Alt+X' : undefined"
          :aria-pressed="
            capture.phase.value === 'recording' || capture.phase.value === 'starting'
          "
          :aria-busy="
            ['selecting', 'starting', 'finishing'].includes(capture.phase.value)
          "
          :disabled="recordingDisabled(capture)"
          @mousedown.prevent
          @click="toggleRecording(capture)"
        >
          <svg
            aria-hidden="true"
            width="17"
            height="17"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="1.8"
          >
            <rect
              v-if="capture.phase.value !== 'idle'"
              x="5"
              y="5"
              width="14"
              height="14"
              rx="2"
              fill="currentColor"
              stroke="none"
            />
            <g
              v-else-if="source === 'display'"
              stroke-linecap="round"
              stroke-linejoin="round"
            >
              <path d="M3 9h4l5-4v14l-5-4H3z" />
              <path d="M16 8a6 6 0 0 1 0 8m3-11a10 10 0 0 1 0 14" />
            </g>
            <g v-else stroke-linecap="round">
              <rect x="9" y="2" width="6" height="13" rx="3" />
              <path d="M5 10v2a7 7 0 0 0 14 0v-2m-7 9v3m-3 0h6" />
            </g>
          </svg>
        </button>
        <button
          type="submit"
          class="send"
          :disabled="
            disabled ||
            sending ||
            (!draft.trim() && !images.length && !preparing && !activeRecorder)
          "
        >
          Отправить
        </button>
      </form>
    </section>
  </div>
</template>

<script setup lang="ts">
import {
  computed,
  nextTick,
  onMounted,
  onUnmounted,
  reactive,
  ref,
  watch,
} from 'vue'

import AssistantReply from './AssistantReply.vue'
import AutoAnswers from './AutoAnswers.vue'
import AuthorLabel from './AuthorLabel.vue'
import { createDictationDraft } from './dictationDraft'
import type { ClassifyQuestion } from './interviewQuestions'
import { useDictation, type Transcribe } from './useDictation'
import { usePastedImages } from './usePastedImages'
import type { Channel, RoomMessage, RoomSelection } from './useRoom'
import { useSharedSelection } from './useSharedSelection'

const props = defineProps<{
  channel: Channel
  title: string
  placeholder?: string
  messages: RoomMessage[]
  imageBaseUrl: string
  me: string
  connected: boolean
  onlineAuthors: ReadonlySet<string> | null
  disabled: boolean
  collapsed?: boolean
  busy?: boolean
  peerSelections?: ReadonlyMap<string, RoomSelection>
  transcribe?: Transcribe
  classifyQuestion?: ClassifyQuestion
  sendAutomaticQuestion?: (text: string) => Promise<boolean>
  savedSelections?: readonly RoomSelection[]
  markError?: string
  publishSelection?: (range: RoomSelection | null) => void
  toggleMark?: (range: RoomSelection) => boolean
  send: (channel: Channel, text: string, images: File[]) => Promise<void>
}>()

const log = ref<HTMLElement | null>(null)
if (props.channel !== 'chat')
  useSharedSelection(
    log,
    () => [
      props.messages,
      props.messages[props.messages.length - 1]?.text,
      props.busy,
    ],
    () => props.peerSelections,
    () => props.savedSelections,
    (range) => props.publishSelection?.(range),
    (range) => props.toggleMark?.(range),
    props.channel,
  )
const input = ref<HTMLTextAreaElement | null>(null)
const draft = ref('')
let recordedDraft: ReturnType<typeof createDictationDraft> | undefined
let composition: Promise<void> | undefined
let resolveComposition: (() => void) | undefined
let afterComposition = ''

function beginComposition() {
  composition ??= new Promise<void>((resolve) => {
    resolveComposition = resolve
  })
}

function appendPhrase(text: string) {
  if (composition) {
    afterComposition += (afterComposition ? ' ' : '') + text
    return
  }
  const field = input.value
  if (!field) return
  const separator = field.value && !/\s$/.test(field.value) ? ' ' : ''
  const end = field.value.length
  const { selectionStart, selectionEnd, selectionDirection } = field
  field.setRangeText(separator + text, end, end, 'preserve')
  if (field.selectionDirection !== selectionDirection)
    field.setSelectionRange(selectionStart, selectionEnd, selectionDirection)
  recordedDraft?.appended(field.value, end)
  draft.value = field.value
}

function endComposition() {
  composition = undefined
  if (afterComposition) appendPhrase(afterComposition)
  afterComposition = ''
  resolveComposition?.()
  resolveComposition = undefined
}

type Recorder = ReturnType<typeof useDictation>
const manualTranscribe = props.channel === 'ai' && props.transcribe
const microphone = manualTranscribe
  ? useDictation(manualTranscribe, appendPhrase)
  : undefined
const speaker = manualTranscribe
  ? useDictation(manualTranscribe, appendPhrase, 'display')
  : undefined
const recorders =
  microphone && speaker
    ? [
        { source: 'microphone', capture: microphone },
        { source: 'display', capture: speaker },
      ]
    : []
const activeRecorder = computed(
  () => recorders.find(({ capture }) => capture.phase.value !== 'idle')?.capture,
)
const dictationError = computed(
  () => speaker?.error.value || microphone?.error.value,
)
const sendError = ref('')
const { images, preparing, paste, discard, finishPreparing } =
  usePastedImages(sendError)
const submission = ref<symbol>()
const sending = computed(() => !!submission.value)
const fullAnswers = reactive(new Set<number>())
let awaitingOwnPost = false

async function postAutomatic(text: string) {
  awaitingOwnPost = true
  try {
    const sent = await props.sendAutomaticQuestion!(text)
    if (!sent) awaitingOwnPost = false
    return sent
  } catch (error) {
    awaitingOwnPost = false
    throw error
  }
}

function recordingDisabled(capture: Recorder) {
  return (
    sending.value ||
    capture.phase.value === 'finishing' ||
    (!!activeRecorder.value && activeRecorder.value !== capture) ||
    (capture.phase.value === 'idle' && props.disabled)
  )
}

function recordingLabel(capture: Recorder) {
  switch (capture.phase.value) {
    case 'recording':
      return capture === speaker
        ? 'Остановить запись звука компьютера и отправить'
        : 'Остановить диктовку'
    case 'finishing':
      return 'Завершается распознавание'
    case 'selecting':
    case 'starting':
      return 'Отменить включение записи'
    default:
      return capture === speaker ? 'Записать звук компьютера' : 'Начать диктовку'
  }
}

async function toggleRecording(capture: Recorder) {
  if (recordingDisabled(capture)) return
  sendError.value = ''
  if (capture.phase.value === 'recording') {
    if (capture === speaker && !props.disabled) await submit(true)
    else await capture.finish()
    return
  }
  if (capture.phase.value !== 'idle') {
    capture.cancel()
    return
  }
  for (const { capture: recorder } of recorders) recorder.error.value = ''
  if (capture === speaker && !capture.displayReady.value) {
    if (!(await capture.selectDisplay())) return
  }
  if (props.collapsed || props.disabled) return
  recordedDraft = capture === speaker ? createDictationDraft(draft.value) : undefined
  input.value?.focus({ preventScroll: true })
  await capture.start()
}

function leave() {
  submission.value = undefined
  if (composition) endComposition()
}

if (speaker) {
  const onAudioShortcut = (event: KeyboardEvent) => {
    if (
      event.code !== 'KeyX' ||
      !event.altKey ||
      event.shiftKey ||
      event.metaKey ||
      event.ctrlKey ||
      event.isComposing ||
      event.defaultPrevented ||
      props.collapsed ||
      document.querySelector('dialog[open]')
    )
      return
    event.preventDefault()
    if (!event.repeat) void toggleRecording(speaker)
  }
  onMounted(() => {
    window.addEventListener('keydown', onAudioShortcut)
    window.addEventListener('pagehide', leave)
  })
  onUnmounted(() => {
    window.removeEventListener('keydown', onAudioShortcut)
    window.removeEventListener('pagehide', leave)
    leave()
  })
}

watch(
  () => props.connected,
  (connected) => {
    if (connected) return
    leave()
    const capture = activeRecorder.value
    if (capture) {
      capture.cancel()
      capture.error.value = 'Связь с комнатой потеряна. Диктовка остановлена.'
    }
  },
)
watch(
  () => props.collapsed,
  (collapsed) => {
    if (collapsed) void activeRecorder.value?.finish()
  },
)

function presenceFor(author?: string) {
  if (author === 'assistant') return undefined
  if (author === props.me) return props.connected ? 'online' : 'offline'
  if (!props.onlineAuthors || author === 'guest') return 'unknown'
  const online = author
    ? props.onlineAuthors.has(author)
    : Array.from(props.onlineAuthors).some((id) => id !== props.me)
  return online ? 'online' : 'offline'
}

const latestMessage = computed(() => props.messages[props.messages.length - 1])
watch(
  [() => latestMessage.value?.id, () => props.connected],
  async ([id, connected], [previousId, wasConnected]) => {
    if (!connected || id === previousId) return
    if (id === undefined) {
      fullAnswers.clear()
      return
    }
    const box = log.value
    if (!box) return
    const isAnswer = latestMessage.value?.author === 'assistant'
    const question = isAnswer
      ? props.messages[props.messages.length - 2]
      : latestMessage.value
    const ownPost = awaitingOwnPost && question?.author === props.me
    if (ownPost) awaitingOwnPost = false
    // Measure the reader's position before Vue appends the next turn.
    const distanceFromEnd = box.scrollHeight - box.clientHeight - box.scrollTop
    const nearEnd = distanceFromEnd <= (props.channel === 'chat' ? 48 : 1)
    if (isAnswer && (wasConnected || ownPost)) fullAnswers.add(id)
    if (!ownPost && !nearEnd) return

    await nextTick()
    if (latestMessage.value?.id !== id) return
    const bubble = box.lastElementChild
    if (isAnswer && bubble) {
      box.scrollTop +=
        bubble.getBoundingClientRect().top -
        box.getBoundingClientRect().top -
        box.clientTop -
        parseFloat(getComputedStyle(box).paddingTop)
    } else {
      box.scrollTop = box.scrollHeight
    }
  },
)

async function submit(onlyWithSpeech = false) {
  if (props.disabled || sending.value) return
  const job = Symbol()
  submission.value = job
  sendError.value = ''
  try {
    const [dictationReady, imagesReady] = await Promise.all([
      activeRecorder.value?.finish() ?? true,
      !preparing.value || finishPreparing(),
    ])
    if (!dictationReady || !imagesReady) return
    if (onlyWithSpeech && composition) await composition
    if (submission.value !== job) return
    if (onlyWithSpeech && (!recordedDraft?.hasTranscript() || props.collapsed))
      return
    const original = draft.value
    const text = original.trim()
    const attachments = images.value
    if ((!text && !attachments.length) || props.disabled) return
    if (text.length > 8000) {
      sendError.value = 'Сообщение может содержать до 8000 символов.'
      return
    }
    awaitingOwnPost = true
    await props.send(
      props.channel,
      text,
      attachments.map((image) => image.file),
    )
    if (submission.value !== job) return
    if (draft.value === original) draft.value = ''
    recordedDraft = undefined
    discard(attachments)
  } catch (error) {
    awaitingOwnPost = false
    if (submission.value === job)
      sendError.value =
        error instanceof Error
          ? error.message
          : 'Не удалось отправить сообщение.'
  } finally {
    if (submission.value === job) submission.value = undefined
  }
}

function handleEnter(event: KeyboardEvent) {
  if (event.isComposing || event.shiftKey) return
  event.preventDefault()
  void submit()
}
</script>

<style>
::highlight(sobes-peer-selection),
::highlight(sobes-saved-marks),
::highlight(sobes-system-peer-selection),
::highlight(sobes-system-saved-marks) {
  background-color: var(--room-highlight, #ffe294);
  color: #242424;
}
</style>

<style scoped lang="scss">
@use "./variables" as *;

.panel {
  background-color: var(--room-surface);
  border: 0.5px solid var(--room-line);
  border-radius: 10px;
  min-height: 0;
  min-width: 0;
  padding: 5px 8px;
}

section {
  display: flex;
  flex-direction: column;
  gap: 4px;
  height: 100%;
}

header,
form {
  align-items: center;
  display: flex;
  gap: 6px;
}

header {
  min-height: 28px;

  h2 {
    color: var(--room-text);
    margin-inline-end: auto;
  }
}

.log {
  border-block: 1px solid var(--room-line);
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 6px;
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
  padding-block: 6px;
}

.message {
  align-self: flex-start;
  background: var(--room-raised);
  border-radius: 8px;
  max-width: 100%;
  overflow-wrap: anywhere;
  padding: 5px 9px;
}

.full-answer {
  align-self: stretch;
  flex: none;
  min-height: 100%;
}

.own {
  align-self: flex-end;
  background: var(--room-own);
}

.sender,
.notice {
  color: var(--room-muted);
  font-size: $size-comment;
  font-weight: $weight-title;
}

.body {
  font-size: $size-main;
  white-space: pre-wrap;
}

.draft-images,
.message-images {
  display: flex;
  gap: 5px;
}

.message-images {
  flex-wrap: wrap;
  margin-block-start: 3px;

  a {
    max-width: 100%;
  }

  img {
    border-radius: 4px;
    display: block;
    max-height: 180px;
    max-width: 100%;
  }
}

.draft-images {
  align-items: center;
  flex: none;
  overflow-x: auto;
}

.draft-image {
  flex: none;
  position: relative;

  img {
    border: 1px solid var(--room-line);
    border-radius: 5px;
    display: block;
    height: 54px;
    object-fit: cover;
    width: 68px;
  }

  button {
    align-items: center;
    background: var(--room-surface);
    border: 1px solid var(--room-field-border);
    border-radius: 50%;
    color: var(--room-text);
    cursor: pointer;
    display: flex;
    font-size: 15px;
    height: 22px;
    inset: 2px 2px auto auto;
    justify-content: center;
    padding: 0;
    position: absolute;
    width: 22px;
  }
}

textarea {
  background: var(--room-input);
  border: 1px solid var(--room-field-border);
  border-radius: 8px;
  color: var(--room-text);
  field-sizing: content;
  flex: 1;
  font-size: 16px;
  line-height: 22px;
  max-height: 76px;
  min-height: 34px;
  min-width: 0;
  padding: 5px 8px;
  resize: none;

  &::placeholder {
    color: var(--room-muted);
  }
}

.microphone {
  align-items: center;
  background: var(--room-raised);
  border: 1px solid var(--room-line);
  border-radius: 8px;
  color: var(--room-text);
  cursor: pointer;
  display: inline-flex;
  flex: none;
  height: 34px;
  justify-content: center;
  padding: 0;
  width: 34px;

  &.recording {
    color: var(--room-error);
  }

  &:disabled {
    cursor: default;
    opacity: 0.6;
  }
}

.send {
  background: var(--room-accent);
  border: none;
  border-radius: 8px;
  color: var(--room-on-accent);
  cursor: pointer;
  flex: none;
  font-size: $size-comment;
  font-weight: $weight-title;
  height: 34px;
  margin: 0;
  padding-inline: 10px;
  transition: 0.3s;
  width: auto;

  &:disabled {
    cursor: default;
    opacity: 0.6;
  }

  &:hover:not(:disabled) {
    background: var(--room-accent);
    filter: brightness(1.08);
  }
}

.error {
  color: var(--room-error);
  font-size: $size-comment;
}
</style>
