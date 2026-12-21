<template>
  <main class="work" :data-theme="theme" aria-label="Рабочие созвоны">
    <div class="panel">
      <section aria-labelledby="work-title">
        <header>
          <h1 id="work-title" class="t-title">Рабочие созвоны</h1>
          <span v-if="loading" class="notice" role="status">Загрузка…</span>
          <span v-else-if="busy" class="notice" role="status">ИИ думает…</span>
          <button
            class="action"
            type="button"
            aria-haspopup="dialog"
            aria-controls="work-settings"
            @click="openSettings"
          >
            Параметры
          </button>
        </header>

        <div
          ref="log"
          class="log"
          role="log"
          aria-relevant="additions"
          aria-labelledby="work-title"
          tabindex="0"
          @scroll.passive="updatePinnedState"
        >
          <article
            v-for="card in cards"
            :key="card.id"
            class="card"
            :class="card.kind"
          >
            <div class="card-head">
              <span class="badge">{{ kindLabels[card.kind] }}</span>
              <span class="cue">{{ card.cue }}</span>
              <time
                v-if="card.createdAt"
                class="time"
                :datetime="card.createdAt"
              >
                {{ formatTime(card.createdAt) }}
              </time>
            </div>
            <p class="headline">{{ card.headline }}</p>
            <details v-if="card.details" class="details">
              <summary>Подробнее</summary>
              <AssistantReply :text="card.details" />
            </details>
          </article>
        </div>

        <p
          v-if="preview && (pcActive || micActive)"
          class="preview"
          role="status"
        >
          <span class="sender">{{
            preview.speaker === 'me' ? 'Я:' : 'Коллеги:'
          }}</span>
          {{ preview.text }}
        </p>

        <p v-if="visibleError" class="error" role="alert">{{ visibleError }}</p>

        <div class="controls">
          <button
            type="button"
            class="toggle"
            :class="{ active: pcActive }"
            :disabled="!pcActive && loading"
            :aria-busy="
              pcDictation.phase.value === 'selecting' ||
              pcDictation.phase.value === 'starting'
            "
            @click="togglePc"
          >
            {{ pcActive ? 'Звук ПК: стоп' : 'Звук ПК' }}
          </button>
          <button
            type="button"
            class="toggle"
            :class="{ active: micActive }"
            :disabled="!micActive && loading"
            :aria-busy="micDictation.phase.value === 'starting'"
            @click="toggleMic"
          >
            {{ micActive ? 'Микрофон: стоп' : 'Микрофон' }}
          </button>
          <button
            type="button"
            class="screen"
            :disabled="loading || screenAsking || asking || nudging"
            :aria-busy="screenCapture.capturing.value || screenAsking"
            @click="askWithScreen"
          >
            {{ screenAsking ? 'Экран…' : 'Экран' }}
          </button>
          <button
            type="button"
            class="nudge"
            :disabled="!canNudge"
            @click="nudgeNow"
          >
            Подсказать
          </button>
        </div>

        <form @submit.prevent="submitManual">
          <textarea
            v-model="manualDraft"
            rows="1"
            placeholder="Вопрос для ИИ или контекст…"
            aria-label="Вопрос для ИИ или контекст"
            @keydown.enter="handleEnter"
            @compositionstart="composing = true"
            @compositionend="composing = false"
          />
          <button
            type="submit"
            class="send"
            :disabled="loading || asking || !manualDraft.trim()"
          >
            Отправить
          </button>
        </form>
      </section>
    </div>

    <dialog
      id="work-settings"
      ref="settingsDialog"
      aria-labelledby="work-settings-title"
      @click.self="closeSettings"
      @cancel.prevent="closeSettings"
    >
      <div class="settings-content">
        <header class="settings-header">
          <h2 id="work-settings-title" class="t-title">Параметры</h2>
          <button
            class="action close"
            type="button"
            aria-label="Закрыть параметры"
            :disabled="!!savingField || resetting"
            @click="closeSettings"
          >
            <span aria-hidden="true">×</span>
          </button>
        </header>

        <section class="settings-section" aria-labelledby="work-local-title">
          <h3 id="work-local-title" class="t-title">Личные настройки</h3>
          <fieldset class="options theme-options">
            <legend>Тема</legend>
            <label v-for="option in themes" :key="option.value" class="option">
              <input
                type="radio"
                name="work-theme"
                :value="option.value"
                :checked="theme === option.value"
                @change="setTheme(option.value)"
              />
              {{ option.label }}
            </label>
          </fieldset>
        </section>

        <section class="settings-section" aria-labelledby="work-call-title">
          <h3 id="work-call-title" class="t-title">Текущий созвон</h3>
          <p v-if="settingsError" class="error" role="alert">
            {{ settingsError }}
          </p>
          <label class="editor">
            Тема или формат созвона
            <input
              v-model="callGoal"
              type="text"
              maxlength="1000"
              :disabled="!saved || !!savingField || resetting"
              placeholder="Например: первый день с лидом, груминг, дейлик"
            />
          </label>
          <div class="actions">
            <button
              class="action primary"
              type="button"
              :disabled="
                !saved ||
                !!savingField ||
                resetting ||
                callGoal === saved.settings.callGoal
              "
              @click="saveSetting('callGoal', callGoal)"
            >
              {{ savingField === 'callGoal' ? 'Сохраняем…' : 'Сохранить тему' }}
            </button>
            <button
              class="action"
              type="button"
              :disabled="
                !saved ||
                !!savingField ||
                resetting ||
                (!cards.length && !turns.length)
              "
              @click="resetSession"
            >
              {{
                resetting
                  ? 'Очищаем…'
                  : `Очистить текущий созвон (${cards.length})`
              }}
            </button>
          </div>

          <details v-if="turns.length" class="transcript">
            <summary>Стенограмма звонка ({{ turns.length }})</summary>
            <div class="transcript-list">
              <p v-for="turn in turns" :key="turn.id" class="transcript-item">
                <span class="sender">{{
                  turn.speaker === 'me' ? 'Я:' : 'Коллеги:'
                }}</span>
                {{ turn.text }}
              </p>
            </div>
          </details>
        </section>

        <section class="settings-section" aria-labelledby="work-memory-title">
          <h3 id="work-memory-title" class="t-title">Память и профиль</h3>
          <fieldset
            v-if="models.length"
            class="options"
            :disabled="!saved || !!savingField || resetting"
          >
            <legend>Модель</legend>
            <label v-for="item in models" :key="item.id" class="option">
              <input
                type="radio"
                name="work-model"
                :value="item.id"
                :checked="saved?.settings.model === item.id"
                @change="saveSetting('model', item.id)"
              />
              <span>{{ item.label }}</span>
            </label>
          </fieldset>

          <label class="editor">
            Память проекта (пополняется созвонами и сохраняется между ними)
            <textarea
              v-model="projectMemory"
              rows="5"
              maxlength="16000"
              :disabled="!saved || !!savingField || resetting"
              placeholder="Стек компании, сервисы, репозитории, процессы, узкие места…"
            />
          </label>
          <div class="actions">
            <button
              class="action primary"
              type="button"
              :disabled="
                !saved ||
                !!savingField ||
                resetting ||
                projectMemory === saved.settings.projectMemory
              "
              @click="saveSetting('projectMemory', projectMemory)"
            >
              {{
                savingField === 'projectMemory'
                  ? 'Сохраняем…'
                  : 'Сохранить память'
              }}
            </button>
          </div>

          <label class="editor">
            Мой профиль и стек
            <textarea
              v-model="profile"
              rows="4"
              maxlength="16000"
              :disabled="!saved || !!savingField || resetting"
              placeholder="Твой опыт и стек, чтобы подсказки по технологиям опирались на реальные кейсы…"
            />
          </label>
          <div class="actions">
            <button
              class="action primary"
              type="button"
              :disabled="
                !saved ||
                !!savingField ||
                resetting ||
                profile === saved.settings.profile
              "
              @click="saveSetting('profile', profile)"
            >
              {{
                savingField === 'profile' ? 'Сохраняем…' : 'Сохранить профиль'
              }}
            </button>
          </div>

          <label class="editor">
            Промпт для диктовки
            <textarea
              v-model="dictationPrompt"
              rows="3"
              maxlength="4000"
              :disabled="!saved || !!savingField || resetting"
              placeholder="Термины и названия сервисов проекта для точного распознавания…"
            />
          </label>
          <div class="actions">
            <button
              class="action primary"
              type="button"
              :disabled="
                !saved ||
                !!savingField ||
                resetting ||
                dictationPrompt === saved.settings.dictationPrompt
              "
              @click="saveSetting('dictationPrompt', dictationPrompt)"
            >
              {{
                savingField === 'dictationPrompt'
                  ? 'Сохраняем…'
                  : 'Сохранить промпт'
              }}
            </button>
          </div>
        </section>
      </div>
    </dialog>
  </main>
</template>

<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, shallowRef, watch } from 'vue'

import AssistantReply from '../help-sobes/AssistantReply.vue'
import { useDictation } from '../help-sobes/useDictation'
import {
  createCallMonitor,
  type SpeechPreview,
  type WorkSpeaker,
} from './callMonitor'
import { useScreenCapture } from './screenCapture'

type CardKind = 'correction' | 'tech' | 'question' | 'insight' | 'answer'

interface WorkCard {
  id: number
  kind: CardKind
  cue: string
  headline: string
  details: string
  createdAt: string
}

interface WorkTurn {
  id: number
  speaker: WorkSpeaker
  text: string
  createdAt: string
}

interface WorkSettings {
  model: string
  profile: string
  projectMemory: string
  dictationPrompt: string
  callGoal: string
}

interface ModelOption {
  id: string
  label: string
}

interface WorkSnapshot {
  cards: WorkCard[]
  turns: WorkTurn[]
  settings: WorkSettings
  models: ModelOption[]
}

const apiUrl = (import.meta.env.VITE_WORK_API_URL || '/api/help-work').replace(
  /\/$/,
  '',
)

const kindLabels: Record<CardKind, string> = {
  correction: 'Поправка',
  tech: 'Технология',
  question: 'Спросить',
  insight: 'Мысль',
  answer: 'Ответ',
}

const themes = [
  { value: 'dark', label: 'Тёмная' },
  { value: 'light', label: 'Светлая' },
] as const
type Theme = (typeof themes)[number]['value']

const themeKey = 'help-work.theme'
const storedTheme = localStorage.getItem(themeKey)
const theme = ref<Theme>(storedTheme === 'light' ? 'light' : 'dark')
function setTheme(next: Theme) {
  theme.value = next
  localStorage.setItem(themeKey, next)
}

const timeFormat = new Intl.DateTimeFormat(undefined, {
  hour: '2-digit',
  minute: '2-digit',
})
function formatTime(iso: string) {
  const value = Date.parse(iso)
  return Number.isFinite(value) ? timeFormat.format(value) : ''
}

const saved = shallowRef<WorkSnapshot>()
const cards = ref<WorkCard[]>([])
const turns = ref<WorkTurn[]>([])
const models = computed(() => saved.value?.models ?? [])

const loading = ref(true)
const monitorBusy = ref(false)
const asking = ref(false)
const nudging = ref(false)
const screenAsking = ref(false)
const busy = computed(
  () =>
    monitorBusy.value || asking.value || nudging.value || screenAsking.value,
)

const runtimeError = ref('')
const settingsError = ref('')
const preview = ref<SpeechPreview | null>(null)
const manualDraft = ref('')
const composing = ref(false)
const log = ref<HTMLElement | null>(null)
const settingsDialog = ref<HTMLDialogElement | null>(null)

const savingField = ref<keyof WorkSettings | null>(null)
const resetting = ref(false)

const goalDraft = ref<string>()
const callGoal = computed({
  get: () => goalDraft.value ?? saved.value?.settings.callGoal ?? '',
  set: (value: string) => {
    goalDraft.value = value
  },
})

const memoryDraft = ref<string>()
const projectMemory = computed({
  get: () => memoryDraft.value ?? saved.value?.settings.projectMemory ?? '',
  set: (value: string) => {
    memoryDraft.value = value
  },
})

const profileDraft = ref<string>()
const profile = computed({
  get: () => profileDraft.value ?? saved.value?.settings.profile ?? '',
  set: (value: string) => {
    profileDraft.value = value
  },
})

const dictationDraft = ref<string>()
const dictationPrompt = computed({
  get: () => dictationDraft.value ?? saved.value?.settings.dictationPrompt ?? '',
  set: (value: string) => {
    dictationDraft.value = value
  },
})

async function apiRequest<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response
  try {
    response = await fetch(apiUrl + path, { ...init, credentials: 'omit' })
  } catch (error) {
    if (init?.signal?.aborted) throw error
    throw new Error('Не удалось связаться с сервером.')
  }
  if (!response.ok) {
    if (response.status === 413 && path === '/transcriptions') {
      throw new Error('Аудиофрагмент слишком большой.')
    }
    if (response.status === 413 && path === '/ask') {
      throw new Error('Снимок экрана превышает допустимый размер 4 МБ.')
    }
    const body = await response.json().catch(() => null)
    throw new Error(body?.message || body?.error || 'Сервер отклонил запрос.')
  }
  if (response.status === 204) return undefined as T
  return response.json() as Promise<T>
}

function updateStoredMemory(nextMemory: string) {
  if (!saved.value) return
  saved.value = {
    ...saved.value,
    settings: { ...saved.value.settings, projectMemory: nextMemory },
  }
}

let pinnedToBottom = true
let logResizeObserver: ResizeObserver | undefined

function updatePinnedState() {
  const box = log.value
  if (!box) return
  pinnedToBottom = box.scrollHeight - box.scrollTop - box.clientHeight <= 56
}

function scrollLogToEnd() {
  const box = log.value
  if (!box) return
  box.scrollTop = box.scrollHeight
  pinnedToBottom = true
}

async function scrollToBottom() {
  await nextTick()
  scrollLogToEnd()
  if (typeof window !== 'undefined' && window.requestAnimationFrame) {
    window.requestAnimationFrame(scrollLogToEnd)
  }
}

function pushCards(incoming: WorkCard[]) {
  if (!incoming.length) return
  const existing = new Set(cards.value.map((item) => item.id))
  const fresh = incoming.filter((item) => !existing.has(item.id))
  if (!fresh.length) return
  cards.value = [...cards.value, ...fresh]
  void scrollToBottom()
}

const monitor = createCallMonitor({
  async sendTurn(speaker, text, signal) {
    runtimeError.value = ''
    const result = await apiRequest<{
      echo: boolean
      turn: WorkTurn | null
      cards: WorkCard[]
      projectMemory: string
    }>('/turns', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ speaker, text }),
      signal,
    })
    if (result.turn) turns.value = [...turns.value, result.turn]
    updateStoredMemory(result.projectMemory)
    pushCards(result.cards)
  },
  onPreview(next) {
    preview.value = next
  },
  onBusyChange(active) {
    monitorBusy.value = active
  },
  onError(cause) {
    runtimeError.value =
      cause instanceof Error ? cause.message : 'Не удалось проанализировать реплику.'
  },
})

async function transcribeAudio(audio: Blob, signal: AbortSignal) {
  for (let attempt = 0; ; attempt++) {
    const body = new FormData()
    body.append('file', audio, 'dictation.wav')
    try {
      const result = await apiRequest<{ text: string }>('/transcriptions', {
        method: 'POST',
        body,
        signal,
      })
      return result.text
    } catch (error) {
      if (signal.aborted || attempt >= 1) throw error
      await new Promise((resolve) => window.setTimeout(resolve, 400))
    }
  }
}

const pcDictation = useDictation(
  transcribeAudio,
  (text) => monitor.append('colleagues', text),
  'display',
  {
    onActivity: () => {},
    onPause: () => monitor.onPause('colleagues'),
  },
)

const micDictation = useDictation(
  transcribeAudio,
  (text) => monitor.append('me', text),
  'microphone',
  {
    onActivity: () => {},
    onPause: () => monitor.onPause('me'),
  },
)

const pcActive = computed(() => pcDictation.phase.value !== 'idle')
const micActive = computed(() => micDictation.phase.value !== 'idle')

watch([pcActive, micActive], ([pc, mic]) => {
  if (!pc && !mic) preview.value = null
})

const visibleError = computed(
  () =>
    pcDictation.error.value ||
    micDictation.error.value ||
    runtimeError.value,
)

const screenCapture = useScreenCapture([
  '.work .panel',
  '.work .controls .toggle',
  '.work .controls .nudge',
  '.work .send',
])

const canNudge = computed(
  () =>
    !loading.value &&
    !nudging.value &&
    !asking.value &&
    !screenAsking.value &&
    (turns.value.length > 0 ||
      !!preview.value ||
      !!saved.value?.settings.callGoal.trim() ||
      !!saved.value?.settings.projectMemory.trim()),
)

async function togglePc() {
  runtimeError.value = ''
  if (pcActive.value) {
    await pcDictation.finish()
    monitor.onPause('colleagues')
    return
  }
  if (!pcDictation.displayReady.value && !(await pcDictation.selectDisplay()))
    return
  void pcDictation.start()
}

async function toggleMic() {
  runtimeError.value = ''
  if (micActive.value) {
    await micDictation.finish()
    monitor.onPause('me')
    return
  }
  void micDictation.start()
}

async function nudgeNow() {
  if (!canNudge.value) return
  nudging.value = true
  runtimeError.value = ''
  try {
    await monitor.flushNow()
    const result = await apiRequest<{
      cards: WorkCard[]
      projectMemory: string
    }>('/ask', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    })
    updateStoredMemory(result.projectMemory)
    pushCards(result.cards)
  } catch (cause) {
    runtimeError.value =
      cause instanceof Error ? cause.message : 'Не удалось получить подсказку.'
  } finally {
    nudging.value = false
  }
}

async function askWithScreen() {
  if (loading.value || screenAsking.value || asking.value || nudging.value)
    return
  screenAsking.value = true
  runtimeError.value = ''
  try {
    const screenshot = await screenCapture.captureWorkspaceBlob()
    await monitor.flushNow()
    const note = manualDraft.value.trim()
    const body = new FormData()
    body.append('image', screenshot, 'screen.webp')
    if (note) body.append('text', note)
    const result = await apiRequest<{
      cards: WorkCard[]
      projectMemory: string
    }>('/ask', {
      method: 'POST',
      body,
    })
    if (note) manualDraft.value = ''
    updateStoredMemory(result.projectMemory)
    pushCards(result.cards)
  } catch (cause) {
    runtimeError.value =
      cause instanceof Error ? cause.message : 'Не удалось разобрать экран.'
  } finally {
    screenAsking.value = false
  }
}

function handleEnter(event: KeyboardEvent) {
  if (event.shiftKey || composing.value || event.isComposing) return
  event.preventDefault()
  void submitManual()
}

async function submitManual() {
  const text = manualDraft.value.trim()
  if (!text || loading.value || asking.value) return
  asking.value = true
  runtimeError.value = ''
  try {
    await monitor.flushNow()
    const result = await apiRequest<{
      cards: WorkCard[]
      projectMemory: string
    }>('/ask', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text }),
    })
    manualDraft.value = ''
    updateStoredMemory(result.projectMemory)
    pushCards(result.cards)
  } catch (cause) {
    runtimeError.value =
      cause instanceof Error ? cause.message : 'Не удалось отправить запрос.'
  } finally {
    asking.value = false
  }
}

function openSettings() {
  settingsError.value = ''
  if (!settingsDialog.value?.open) settingsDialog.value?.showModal()
}

function closeSettings() {
  if (savingField.value || resetting.value) return
  settingsDialog.value?.close()
}

async function saveSetting<K extends keyof WorkSettings>(
  field: K,
  value: WorkSettings[K],
) {
  if (!saved.value || savingField.value || resetting.value) return
  savingField.value = field
  settingsError.value = ''
  try {
    const updated = await apiRequest<WorkSettings>('/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ [field]: value }),
    })
    saved.value = { ...saved.value, settings: updated }
    if (field === 'callGoal') goalDraft.value = undefined
    if (field === 'projectMemory') memoryDraft.value = undefined
    if (field === 'profile') profileDraft.value = undefined
    if (field === 'dictationPrompt') dictationDraft.value = undefined
  } catch (cause) {
    settingsError.value =
      cause instanceof Error ? cause.message : 'Не удалось сохранить настройку.'
  } finally {
    savingField.value = null
  }
}

async function resetSession() {
  if (
    !saved.value ||
    savingField.value ||
    resetting.value ||
    (!cards.value.length && !turns.value.length) ||
    !window.confirm(
      'Очистить подсказки и стенограмму текущего созвона? Память проекта и профиль сохранятся.',
    )
  )
    return
  resetting.value = true
  settingsError.value = ''
  try {
    monitor.clear()
    await apiRequest<void>('/session', { method: 'DELETE' })
    cards.value = []
    turns.value = []
  } catch (cause) {
    settingsError.value =
      cause instanceof Error ? cause.message : 'Не удалось очистить созвон.'
  } finally {
    resetting.value = false
  }
}

async function loadInitial() {
  loading.value = true
  runtimeError.value = ''
  try {
    const snapshot = await apiRequest<WorkSnapshot>('')
    saved.value = snapshot
    cards.value = snapshot.cards
    turns.value = snapshot.turns
    void scrollToBottom()
  } catch (cause) {
    runtimeError.value =
      cause instanceof Error
        ? cause.message
        : 'Не удалось загрузить состояние созвона.'
  } finally {
    loading.value = false
  }
}

onMounted(() => {
  if (typeof ResizeObserver !== 'undefined' && log.value) {
    logResizeObserver = new ResizeObserver(() => {
      if (pinnedToBottom) scrollLogToEnd()
    })
    logResizeObserver.observe(log.value)
  }
  void loadInitial()
})

onUnmounted(() => {
  logResizeObserver?.disconnect()
  monitor.stop()
})
</script>

<style>
html:has(.work) {
  background-color: #eeeef0;
}

:where(.work, .work *) {
  margin: 0;
}

.work :where(p, h1, h2, h3, h4, h5, h6) {
  overflow-wrap: break-word;
}

.work .t-title {
  color: var(--room-text);
  font-size: 16px;
  font-weight: 600;
}

@media (width <= 1000px) {
  .work .t-title {
    font-size: 15px;
  }
}
</style>

<style scoped lang="scss">
@use "../help-sobes/variables" as *;

.work {
  --room-page: #191a1c;
  --room-surface: #222325;
  --room-raised: #2e3033;
  --room-own: #323c48;
  --room-input: #282a2d;
  --room-code: #1b1d20;
  --room-text: #ececee;
  --room-muted: #b6b9c0;
  --room-line: #414348;
  --room-field-border: #6b6e76;
  --room-accent: #a4cafa;
  --room-on-accent: #17283d;
  --room-error: #ffa8a8;
  --room-online: #6bcd98;
  --room-offline: #ff9393;
  --room-highlight: #e7c37d;

  isolation: isolate;
  background: var(--room-page);
  color: var(--room-text);
  color-scheme: dark;
  display: flex;
  flex-direction: column;
  height: 100dvh;
  padding: 4px;

  &[data-theme='light'] {
    --room-page: #eeeef0;
    --room-surface: #fff;
    --room-raised: #{$palette-bg};
    --room-own: #e8f3ff;
    --room-input: #fff;
    --room-code: #fff;
    --room-text: #{$color-main};
    --room-muted: #{$color-comment};
    --room-line: #d9d9d9;
    --room-field-border: #818a95;
    --room-accent: #1664ad;
    --room-on-accent: #fff;
    --room-error: #a32121;
    --room-online: #197242;
    --room-offline: #b02d3b;
    --room-highlight: #c88719;

    color-scheme: light;
  }

  :focus-visible {
    outline: 2px solid var(--room-accent);
    outline-offset: 1px;
  }
}

.panel {
  background-color: var(--room-surface);
  border: 0.5px solid var(--room-line);
  border-radius: 10px;
  flex: 1;
  min-height: 0;
  min-width: 0;
  padding: 5px 8px;
}

section {
  display: flex;
  flex-direction: column;
  gap: 5px;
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

  h1 {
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

.card {
  background: var(--room-raised);
  border: 1px solid transparent;
  border-inline-start: 3px solid var(--room-accent);
  border-radius: 8px;
  display: grid;
  gap: 4px;
  padding: 6px 10px;

  &:last-child {
    border-color: var(--room-field-border);
    border-inline-start-width: 3px;
  }

  &.correction {
    background: var(--room-own);
    border-inline-start-color: var(--room-offline);
  }

  &.tech {
    border-inline-start-color: var(--room-highlight);
  }

  &.question {
    border-inline-start-color: var(--room-accent);
  }

  &.insight {
    border-inline-start-color: var(--room-online);
  }
}

.card-head {
  align-items: center;
  display: flex;
  flex-wrap: wrap;
  font-size: $size-comment;
  gap: 6px;
}

.badge {
  color: var(--room-text);
  font-weight: $weight-title;
}

.card.correction .badge {
  color: var(--room-offline);
}

.card.tech .badge {
  color: var(--room-highlight);
}

.card.question .badge {
  color: var(--room-accent);
}

.card.insight .badge {
  color: var(--room-online);
}

.cue,
.time,
.notice,
.sender {
  color: var(--room-muted);
  font-size: $size-comment;
}

.sender {
  font-weight: $weight-title;
}

.time {
  font-variant-numeric: tabular-nums;
  margin-inline-start: auto;
}

.headline {
  font-size: $size-main;
  line-height: 1.4;
  white-space: pre-wrap;
}

.details {
  border-top: 1px solid var(--room-line);
  padding-top: 4px;

  summary {
    color: var(--room-muted);
    cursor: pointer;
    font-size: $size-comment;
    user-select: none;
  }

  > :not(summary) {
    margin-top: 4px;
  }
}

.preview {
  background: var(--room-raised);
  border-radius: 6px;
  font-size: $size-comment;
  max-height: 3.4em;
  overflow-y: auto;
  padding: 4px 8px;
}

.controls {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.toggle,
.screen,
.nudge {
  border: 0;
  border-radius: 8px;
  color: var(--room-on-accent);
  cursor: pointer;
  flex: 1 1 auto;
  font-size: $size-comment;
  font-weight: $weight-title;
  min-height: 34px;
  padding-inline: 8px;
  white-space: nowrap;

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

.screen {
  background: var(--room-raised);
  border: 1px solid var(--room-field-border);
  color: var(--room-text);
}

.nudge {
  background: var(--room-accent);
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
  padding-inline: 10px;

  &:disabled {
    cursor: default;
    opacity: 0.6;
  }
}

dialog {
  background: var(--room-surface);
  border: 1px solid var(--room-line);
  border-radius: 12px;
  color: var(--room-text);
  margin: auto;
  max-height: calc(100dvh - 16px);
  overscroll-behavior: contain;
  padding: 0;
  width: min(520px, calc(100% - 16px));

  &::backdrop {
    background: rgb(0 0 0 / 45%);
  }
}

.settings-content {
  display: grid;
  gap: 12px;
  padding: 16px;
}

.settings-header,
.actions {
  align-items: center;
  display: flex;
  gap: 8px;
}

.settings-header {
  justify-content: space-between;
}

.actions {
  flex-wrap: wrap;
}

.settings-section {
  border-top: 1px solid var(--room-line);
  display: grid;
  gap: 10px;
  padding-top: 10px;
}

.options {
  border: 0;
  display: grid;
  gap: 4px;
  min-width: 0;
  padding: 0;

  legend {
    color: var(--room-muted);
    font-size: $size-comment;
    margin-bottom: 4px;
  }
}

.theme-options {
  grid-template-columns: repeat(2, minmax(0, 1fr));
}

.option {
  align-items: center;
  border: 1px solid var(--room-line);
  border-radius: 8px;
  cursor: pointer;
  display: flex;
  font-size: $size-main;
  gap: 8px;
  min-height: 34px;
  padding: 4px 10px;

  input {
    accent-color: var(--room-accent);
  }

  &:has(:checked) {
    background: var(--room-own);
    border-color: var(--room-accent);
  }
}

.editor {
  color: var(--room-muted);
  display: grid;
  font-size: $size-comment;
  gap: 6px;

  textarea,
  input {
    background: var(--room-input);
    border: 1px solid var(--room-field-border);
    border-radius: 8px;
    color: var(--room-text);
    font-size: 16px;
    max-height: 36dvh;
    min-width: 0;
    padding: 8px 10px;
  }

  textarea {
    field-sizing: fixed;
    line-height: 1.4;
    min-height: 76px;
    resize: vertical;
  }
}

.transcript {
  border: 1px solid var(--room-line);
  border-radius: 8px;
  padding: 6px 10px;

  summary {
    color: var(--room-muted);
    cursor: pointer;
    font-size: $size-comment;
  }
}

.transcript-list {
  display: grid;
  gap: 4px;
  margin-top: 6px;
  max-height: 28dvh;
  overflow-y: auto;
}

.transcript-item {
  font-size: $size-comment;
}

.action {
  background: var(--room-raised);
  border: none;
  border-radius: 6px;
  color: var(--room-text);
  cursor: pointer;
  font-size: $size-comment;
  min-height: 28px;
  padding: 3px 9px;

  &:disabled {
    cursor: default;
    opacity: 0.6;
  }
}

.close {
  align-items: center;
  display: inline-flex;
  font-size: 20px;
  justify-content: center;
  line-height: 1;
  min-width: 32px;
}

.primary {
  background: var(--room-accent);
  color: var(--room-on-accent);
}

.error {
  color: var(--room-error);
  font-size: $size-comment;
}
</style>
