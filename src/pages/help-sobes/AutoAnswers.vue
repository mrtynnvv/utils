<template>
  <p v-if="error" class="error" role="alert">{{ error }}</p>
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
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, watch } from 'vue'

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

.toggle {
  background: var(--room-online);
  border: 0;
  border-radius: 8px;
  color: var(--room-on-accent);
  cursor: pointer;
  flex: none;
  font-size: $size-main;
  font-weight: $weight-title;
  min-height: 34px;

  &.active {
    background: var(--room-offline);
  }

  &:disabled {
    cursor: default;
    opacity: 0.6;
  }
}

.error {
  color: var(--room-error);
  font-size: $size-comment;
}
</style>
