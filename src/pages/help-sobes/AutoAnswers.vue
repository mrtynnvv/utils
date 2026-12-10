<template>
  <div
    v-if="transcript"
    ref="preview"
    class="preview"
    role="status"
    aria-label="Распознанный текст"
  >
    <slot :text="transcript" />
  </div>
  <p v-if="error" class="error" role="alert">{{ error }}</p>
  <div class="controls">
    <button
      type="button"
      class="toggle"
      :class="{ active }"
      :disabled="!active && (disabled || !connected)"
      :aria-busy="phase === 'selecting' || phase === 'starting'"
      @click="toggle"
    >
      {{ active ? 'Стоп' : 'Старт' }}
    </button>
    <button
      type="button"
      class="answer"
      :disabled="!canAnswer || disabled || !connected"
      @click="interview?.answerNow()"
    >
      Ответ
    </button>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'

import {
  createInterviewQuestions,
  type ClassifyQuestion,
} from './interviewQuestions'
import { useDictation, type Transcribe } from './useDictation'

const props = defineProps<{
  transcribe: Transcribe
  classifyQuestion: ClassifyQuestion
  sendAutomaticQuestion: (text: string) => Promise<boolean>
  connected: boolean
  disabled: boolean
  busy?: boolean
  collapsed?: boolean
}>()

let interview: ReturnType<typeof createInterviewQuestions> | undefined
const transcript = ref('')
const canAnswer = ref(false)
const preview = ref<HTMLElement | null>(null)

watch(transcript, async (text) => {
  if (!text) return
  const box = preview.value
  if (box && box.scrollHeight - box.scrollTop - box.clientHeight > 2) return
  await nextTick()
  if (preview.value) preview.value.scrollTop = preview.value.scrollHeight
})

const { phase, error, displayReady, selectDisplay, start, cancel } =
  useDictation(
    (audio, signal) => props.transcribe(audio, signal),
    (text) => interview?.append(text),
    'display',
    {
      onActivity: (speaking) => interview?.onActivity(speaking),
      onPause: () => interview?.onPause(),
    },
  )
const active = computed(() => phase.value !== 'idle')

async function toggle() {
  if (active.value) {
    cancel()
    return
  }
  if (!displayReady.value && !(await selectDisplay())) return
  if (!props.connected || props.disabled || props.collapsed) return
  void start()
}

watch(
  phase,
  (value) => {
    if (value !== 'recording') {
      interview?.stop()
      interview = undefined
      return
    }
    interview = createInterviewQuestions({
      classify: props.classifyQuestion,
      canSend: () =>
        !props.busy && !props.disabled && props.connected && !props.collapsed,
      send: props.sendAutomaticQuestion,
      onDraftChange(text, available) {
        transcript.value = text
        canAnswer.value = available
      },
      fail(cause) {
        error.value =
          cause instanceof Error ? cause.message : 'Не удалось обработать вопрос.'
        cancel()
      },
    })
  },
  { flush: 'sync' },
)

watch(
  [() => props.connected, () => props.collapsed],
  ([connected, collapsed]) => {
    if (!active.value || (connected && !collapsed)) return
    if (!connected)
      error.value = 'Связь с комнатой потеряна. Автоответы остановлены.'
    cancel()
  },
  { flush: 'sync' },
)

watch(
  [() => props.busy, () => props.disabled],
  () => void interview?.processPending(),
)
onBeforeUnmount(() => interview?.stop())
</script>

<style scoped lang="scss">
@use "./variables" as *;

.preview {
  align-self: flex-end;
  max-height: min(30%, 10rem);
  max-width: 100%;
  overflow-y: auto;
}

.controls {
  display: flex;
  gap: 6px;
}

.toggle,
.answer {
  border: 0;
  border-radius: 8px;
  color: var(--room-on-accent);
  cursor: pointer;
  flex: 1;
  font-size: $size-main;
  font-weight: $weight-title;
  min-height: 34px;

  &:disabled {
    cursor: default;
    opacity: 0.6;
  }
}

.toggle {
  background: var(--room-online);

  &.active {
    background: var(--room-offline);
  }
}

.answer {
  background: var(--room-accent);
}

.error {
  color: var(--room-error);
  font-size: $size-comment;
}
</style>
