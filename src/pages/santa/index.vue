<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import {
  FINAL_BADGE,
  FINAL_TEXT,
  SANTA_QUESTIONS,
  WELCOME_BADGE,
  WELCOME_TEXT,
  deriveStageAndMessages,
  formatAnswersSummary,
  resolveAnswerMap,
  type ChatBubble,
  type QuizStage,
  type SantaOption,
  type SantaState,
} from './questions'

const apiUrl = (import.meta.env.VITE_SANTA_API_URL || '/api/santa').replace(/\/$/, '')
const route = useRoute()

const ownerKey = computed(() =>
  typeof route.query.key === 'string' ? route.query.key.trim() : '',
)
const isOwnerMode = computed(() => ownerKey.value.length > 0)

const loading = ref(true)
const ownerForbidden = ref(false)
const error = ref('')
const saving = ref(false)
const isTyping = ref(false)
const copied = ref(false)
const resetting = ref(false)

const serverState = ref<SantaState>({
  startedAt: null,
  updatedAt: null,
  answers: [],
})

const stage = ref<QuizStage>('welcome')
const messages = ref<ChatBubble[]>([
  { id: 'welcome', role: 'bot', badge: WELCOME_BADGE, text: WELCOME_TEXT },
])

const chatFeedRef = ref<HTMLElement | null>(null)
const snowCanvasRef = ref<HTMLCanvasElement | null>(null)

let requestController: AbortController | undefined
let pollTimer: number | undefined
let typingTimer: number | undefined
let rafId: number | undefined

interface Sparkle {
  x: number
  y: number
  vx: number
  vy: number
  size: number
  color: string
  life: number
}
const sparkles: Sparkle[] = []

const pickedAnswers = computed(() => resolveAnswerMap(serverState.value.answers))
const answeredCount = computed(() => pickedAnswers.value.filter(Boolean).length)

const progressPercent = computed(() => {
  if (stage.value === 'welcome') return 8
  if (stage.value === 'done') return 100
  return Math.round(((stage.value + 0.4) / SANTA_QUESTIONS.length) * 100)
})

const activeQuestion = computed(() =>
  typeof stage.value === 'number' ? SANTA_QUESTIONS[stage.value] ?? null : null,
)

const ownerStatus = computed(() => {
  if (!serverState.value.startedAt && answeredCount.value === 0) {
    return { text: '⏳ Ждём Артура', tone: 'idle' as const }
  }
  if (answeredCount.value < SANTA_QUESTIONS.length) {
    return {
      text: `🎄 Отвечает: ${answeredCount.value}/${SANTA_QUESTIONS.length}`,
      tone: 'active' as const,
    }
  }
  return {
    text: `✨ Готово (${SANTA_QUESTIONS.length}/${SANTA_QUESTIONS.length})`,
    tone: 'done' as const,
  }
})

const timeFormatter = new Intl.DateTimeFormat('ru-RU', {
  day: '2-digit',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
})

function formatTimestamp(iso: string | null): string {
  if (!iso) return ''
  const parsed = Date.parse(iso)
  return Number.isFinite(parsed) ? timeFormatter.format(parsed) : ''
}

function scrollChatToBottom(smooth = true) {
  void nextTick(() => {
    requestAnimationFrame(() => {
      const el = chatFeedRef.value
      if (!el) return
      el.scrollTo({ top: el.scrollHeight, behavior: smooth ? 'smooth' : 'auto' })
    })
  })
}

function burstConfetti() {
  const canvas = snowCanvasRef.value
  const width = canvas?.clientWidth || 360
  const height = canvas?.clientHeight || 680
  const colors = ['#fde047', '#fb7185', '#4ade80', '#fbbf24', '#ffffff']
  for (let i = 0; i < 54; i++) {
    sparkles.push({
      x: width * 0.5 + (Math.random() - 0.5) * 100,
      y: height * 0.48,
      vx: (Math.random() - 0.5) * 5.6,
      vy: -Math.random() * 6 - 1.8,
      size: Math.random() * 4 + 2.4,
      color: colors[i % colors.length] ?? '#fde047',
      life: 1,
    })
  }
}

async function fetchState(silent = false) {
  requestController?.abort()
  const controller = new AbortController()
  requestController = controller
  const timeout = window.setTimeout(() => controller.abort(), 10_000)

  if (!silent) error.value = ''
  try {
    const endpoint = isOwnerMode.value
      ? `${apiUrl}/owner?key=${encodeURIComponent(ownerKey.value)}`
      : apiUrl
    const response = await fetch(endpoint, { signal: controller.signal })
    if (response.status === 403 && isOwnerMode.value) {
      ownerForbidden.value = true
      return
    }
    if (!response.ok) {
      throw new Error('HTTP ' + response.status)
    }
    const data = (await response.json()) as SantaState
    ownerForbidden.value = false
    serverState.value = data
    if (!isOwnerMode.value && !silent) {
      const derived = deriveStageAndMessages(data)
      stage.value = derived.stage
      messages.value = derived.messages
      scrollChatToBottom(false)
    }
  } catch (err) {
    if ((err as Error)?.name === 'AbortError') return
    if (!silent) error.value = 'Не удалось подключиться к новогоднему штабу. Обнови страницу.'
  } finally {
    window.clearTimeout(timeout)
    if (!silent) loading.value = false
  }
}

function runTypingTransition(onComplete: () => void, delayMs = 320) {
  isTyping.value = true
  messages.value = [...messages.value, { id: 'typing', role: 'typing' }]
  scrollChatToBottom()
  window.clearTimeout(typingTimer)
  typingTimer = window.setTimeout(() => {
    messages.value = messages.value.filter(m => m.role !== 'typing')
    isTyping.value = false
    onComplete()
    scrollChatToBottom()
  }, delayMs)
}

async function handleStart() {
  if (saving.value || isTyping.value || stage.value !== 'welcome') return
  saving.value = true
  error.value = ''
  try {
    const response = await fetch(`${apiUrl}/start`, { method: 'POST' })
    if (!response.ok) throw new Error('HTTP ' + response.status)
    serverState.value = (await response.json()) as SantaState
    messages.value = [...messages.value, { id: 'start-click', role: 'user', text: 'Далее 🎄' }]
    scrollChatToBottom()
    runTypingTransition(() => {
      const q = SANTA_QUESTIONS[0]
      if (!q) return
      stage.value = 0
      messages.value = [
        ...messages.value,
        {
          id: 'q-0',
          role: 'bot',
          badge: `Вопрос 1 из ${SANTA_QUESTIONS.length} ${q.icon}`,
          text: `1) ${q.title}`,
        },
      ]
    })
  } catch {
    error.value = 'Связь мигнула — нажми «Далее» ещё раз.'
  } finally {
    saving.value = false
  }
}

async function handleBack() {
  if (saving.value || stage.value === 'welcome') return
  window.clearTimeout(typingTimer)
  isTyping.value = false
  saving.value = true
  error.value = ''
  try {
    const response = await fetch(`${apiUrl}/back`, { method: 'POST' })
    if (!response.ok) throw new Error('HTTP ' + response.status)
    const data = (await response.json()) as SantaState
    serverState.value = data
    const derived = deriveStageAndMessages(data)
    stage.value = derived.stage
    messages.value = derived.messages
    scrollChatToBottom()
  } catch {
    error.value = 'Не удалось вернуться на шаг назад — попробуй ещё раз.'
  } finally {
    saving.value = false
  }
}

async function handleOptionPick(option: SantaOption) {
  if (saving.value || isTyping.value || typeof stage.value !== 'number') return
  const currentIdx = stage.value
  saving.value = true
  error.value = ''
  try {
    const response = await fetch(`${apiUrl}/answer`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ questionIndex: currentIdx, optionKey: option.key }),
    })
    if (!response.ok) throw new Error('HTTP ' + response.status)
    serverState.value = (await response.json()) as SantaState

    messages.value = [
      ...messages.value,
      {
        id: `a-${currentIdx}`,
        role: 'user',
        text: `${option.key}) ${option.text} ${option.emoji}`,
      },
    ]
    scrollChatToBottom()

    const nextIdx = currentIdx + 1
    const nextQ = SANTA_QUESTIONS[nextIdx]
    if (nextQ) {
      runTypingTransition(() => {
        stage.value = nextIdx
        messages.value = [
          ...messages.value,
          {
            id: `q-${nextIdx}`,
            role: 'bot',
            badge: `Вопрос ${nextIdx + 1} из ${SANTA_QUESTIONS.length} ${nextQ.icon}`,
            text: `${nextIdx + 1}) ${nextQ.title}`,
          },
        ]
      })
    } else {
      runTypingTransition(() => {
        stage.value = 'done'
        messages.value = [
          ...messages.value,
          {
            id: 'final',
            role: 'bot',
            badge: FINAL_BADGE,
            text: FINAL_TEXT,
          },
        ]
        burstConfetti()
      }, 380)
    }
  } catch {
    error.value = 'Не удалось сохранить ответ — нажми вариант ещё раз.'
  } finally {
    saving.value = false
  }
}

async function copySummary() {
  try {
    await navigator.clipboard.writeText(formatAnswersSummary(serverState.value))
    copied.value = true
    window.setTimeout(() => {
      copied.value = false
    }, 1800)
  } catch {
    error.value = 'Не удалось скопировать автоматически.'
  }
}

async function resetAllAnswers() {
  if (resetting.value || !isOwnerMode.value) return
  if (!window.confirm('Очистить текущие ответы, чтобы Артур прошёл тест с чистого листа?')) {
    return
  }
  resetting.value = true
  error.value = ''
  try {
    const response = await fetch(
      `${apiUrl}?key=${encodeURIComponent(ownerKey.value)}`,
      { method: 'DELETE' },
    )
    if (!response.ok) throw new Error('HTTP ' + response.status)
    serverState.value = (await response.json()) as SantaState
  } catch {
    error.value = 'Не удалось очистить ответы.'
  } finally {
    resetting.value = false
  }
}

function startSnowAnimation() {
  const canvas = snowCanvasRef.value
  if (!canvas) return
  const ctx = canvas.getContext('2d')
  if (!ctx) return

  const flakes = Array.from({ length: 38 }, () => ({
    x: Math.random() * 420,
    y: Math.random() * 820,
    r: Math.random() * 2.1 + 0.8,
    speed: Math.random() * 0.55 + 0.25,
    drift: Math.random() * 0.5 - 0.25,
    alpha: Math.random() * 0.45 + 0.18,
  }))

  const resize = () => {
    const parent = canvas.parentElement
    if (!parent) return
    const rect = parent.getBoundingClientRect()
    const dpr = window.devicePixelRatio || 1
    canvas.width = Math.max(1, Math.floor(rect.width * dpr))
    canvas.height = Math.max(1, Math.floor(rect.height * dpr))
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  }

  resize()
  window.addEventListener('resize', resize)

  const tick = () => {
    const w = canvas.clientWidth || 380
    const h = canvas.clientHeight || 760
    ctx.clearRect(0, 0, w, h)

    for (const f of flakes) {
      f.y += f.speed
      f.x += f.drift + Math.sin(f.y * 0.02) * 0.18
      if (f.y > h + 6) {
        f.y = -6
        f.x = Math.random() * w
      }
      if (f.x > w + 6) f.x = -6
      if (f.x < -6) f.x = w + 6
      ctx.beginPath()
      ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2)
      ctx.fillStyle = `rgba(255, 251, 235, ${f.alpha})`
      ctx.fill()
    }

    for (let i = sparkles.length - 1; i >= 0; i--) {
      const s = sparkles[i]
      if (!s) continue
      s.x += s.vx
      s.y += s.vy
      s.vy += 0.13
      s.life -= 0.016
      if (s.life <= 0) {
        sparkles.splice(i, 1)
        continue
      }
      ctx.globalAlpha = Math.max(0, s.life)
      ctx.fillStyle = s.color
      ctx.beginPath()
      ctx.arc(s.x, s.y, s.size, 0, Math.PI * 2)
      ctx.fill()
      ctx.globalAlpha = 1
    }

    rafId = window.requestAnimationFrame(tick)
  }

  rafId = window.requestAnimationFrame(tick)
  return () => window.removeEventListener('resize', resize)
}

let removeResizeListener: (() => void) | undefined

function setupPolling() {
  window.clearInterval(pollTimer)
  if (isOwnerMode.value) {
    pollTimer = window.setInterval(() => {
      if (document.visibilityState === 'visible' && !ownerForbidden.value) {
        void fetchState(true)
      }
    }, 3500)
  }
}

watch(ownerKey, () => {
  loading.value = true
  void fetchState(false)
  setupPolling()
})

onMounted(() => {
  removeResizeListener = startSnowAnimation()
  void fetchState(false)
  setupPolling()
})

onUnmounted(() => {
  requestController?.abort()
  window.clearInterval(pollTimer)
  window.clearTimeout(typingTimer)
  if (rafId !== undefined) window.cancelAnimationFrame(rafId)
  removeResizeListener?.()
})
</script>

<template>
  <main class="santa-page">
    <div class="santa-shell">
      <canvas ref="snowCanvasRef" class="snow-canvas" aria-hidden="true" />

      <!-- Glowing Top Garland -->
      <div class="garland" aria-hidden="true">
        <svg viewBox="0 0 360 32" preserveAspectRatio="none">
          <path
            d="M -5 4 Q 45 20 90 7 T 180 9 T 270 7 T 365 5"
            fill="none"
            stroke="rgba(255,255,255,0.22)"
            stroke-width="1.3"
          />
          <g class="bulb-a">
            <circle cx="30" cy="12" r="7" fill="rgba(251,191,36,0.28)" />
            <circle cx="30" cy="12" r="3.6" fill="#fde047" />
          </g>
          <g class="bulb-b">
            <circle cx="74" cy="10" r="7" fill="rgba(244,63,94,0.3)" />
            <circle cx="74" cy="10" r="3.6" fill="#fb7185" />
          </g>
          <g class="bulb-c">
            <circle cx="118" cy="11" r="7" fill="rgba(74,222,128,0.28)" />
            <circle cx="118" cy="11" r="3.6" fill="#4ade80" />
          </g>
          <g class="bulb-a">
            <circle cx="162" cy="11" r="7" fill="rgba(251,191,36,0.28)" />
            <circle cx="162" cy="11" r="3.6" fill="#fbbf24" />
          </g>
          <g class="bulb-b">
            <circle cx="204" cy="10" r="7" fill="rgba(96,165,250,0.28)" />
            <circle cx="204" cy="10" r="3.6" fill="#93c5fd" />
          </g>
          <g class="bulb-c">
            <circle cx="248" cy="11" r="7" fill="rgba(244,63,94,0.3)" />
            <circle cx="248" cy="11" r="3.6" fill="#f43f5e" />
          </g>
          <g class="bulb-a">
            <circle cx="292" cy="11" r="7" fill="rgba(74,222,128,0.28)" />
            <circle cx="292" cy="11" r="3.6" fill="#4ade80" />
          </g>
          <g class="bulb-b">
            <circle cx="332" cy="9" r="7" fill="rgba(251,191,36,0.3)" />
            <circle cx="332" cy="9" r="3.6" fill="#fde047" />
          </g>
        </svg>
      </div>

      <!-- OWNER SECRET HQ VIEW (?key=...) -->
      <template v-if="isOwnerMode">
        <header class="frosted-header">
          <div class="header-left">
            <div class="owner-icon">🎁</div>
            <div>
              <h1 class="header-title">Ответы Артура</h1>
              <p class="header-sub">Штаб Тайного Пагасяна</p>
            </div>
          </div>
          <span v-if="!ownerForbidden" class="status-pill" :data-tone="ownerStatus.tone">
            {{ ownerStatus.text }}
          </span>
        </header>

        <div v-if="ownerForbidden" class="center-notice">
          <p class="notice-title">🔒 Неверный ключ доступа</p>
          <p class="notice-sub">Проверь, что секретная ссылка скопирована целиком.</p>
        </div>

        <template v-else>
          <div class="owner-feed">
            <p v-if="serverState.updatedAt" class="updated-time">
              Обновлено: {{ formatTimestamp(serverState.updatedAt) }}
            </p>
            <p v-if="error" class="error-banner" role="alert">{{ error }}</p>

            <article
              v-for="(q, idx) in SANTA_QUESTIONS"
              :key="idx"
              class="answer-card"
              :class="{ answered: Boolean(pickedAnswers[idx]) }"
            >
              <div class="answer-card-head">
                <span>{{ q.icon }} {{ q.shortTopic }}</span>
                <span v-if="pickedAnswers[idx]" class="picked-mark">✓ Выбрано</span>
              </div>
              <p class="answer-question">{{ q.title }}</p>
              <div v-if="pickedAnswers[idx]" class="answer-value">
                <span>{{ pickedAnswers[idx]!.emoji }}</span>
                <span>{{ pickedAnswers[idx]!.key }}) {{ pickedAnswers[idx]!.text }}</span>
              </div>
              <div v-else class="answer-empty">Пока без ответа...</div>
            </article>
          </div>

          <footer class="owner-footer">
            <button type="button" class="gold-btn" @click="copySummary">
              {{ copied ? '✓ Сводка скопирована!' : '📋 Скопировать сводку ответов' }}
            </button>
            <button
              type="button"
              class="ghost-reset-btn"
              :disabled="resetting"
              @click="resetAllAnswers"
            >
              ↻ Сбросить ответы
            </button>
          </footer>
        </template>
      </template>

      <!-- ARTUR'S FESTIVE CHAT-BOT VIEW (/santa) -->
      <template v-else>
        <header class="frosted-header">
          <div class="header-left">
            <div class="santa-avatar">
              🎅
              <span class="online-dot" />
            </div>
            <div>
              <h1 class="header-title">Тайный Пагасян ✨</h1>
              <p class="header-sub">новогодний почтальон</p>
            </div>
          </div>
          <button
            v-if="stage !== 'welcome'"
            type="button"
            class="back-pill"
            :disabled="saving"
            @click="handleBack"
          >
            ← Назад
          </button>
        </header>

        <div class="progress-track" aria-hidden="true">
          <div class="progress-fill" :style="{ width: progressPercent + '%' }" />
        </div>

        <div ref="chatFeedRef" class="chat-feed" role="log" aria-live="polite">
          <div
            v-for="msg in messages"
            :key="msg.id"
            class="msg-row"
            :class="msg.role === 'user' ? 'from-user' : 'from-bot'"
          >
            <div v-if="msg.role !== 'user'" class="mini-avatar" aria-hidden="true">🎅</div>

            <div v-if="msg.role === 'typing'" class="typing-bubble" aria-label="Печатает">
              <span class="dot dot-1" />
              <span class="dot dot-2" />
              <span class="dot dot-3" />
            </div>

            <div v-else-if="msg.role === 'bot'" class="bot-bubble">
              <div v-if="msg.badge" class="bubble-badge">{{ msg.badge }}</div>
              <div class="bubble-text">{{ msg.text }}</div>
            </div>

            <div v-else class="user-bubble">
              {{ msg.text }}
            </div>
          </div>
        </div>

        <footer class="action-tray">
          <p v-if="error" class="error-banner" role="alert">{{ error }}</p>

          <div v-if="loading" class="tray-hint">Подключаем новогодний штаб...</div>

          <div v-else-if="isTyping" class="tray-hint">Тайный Пагасян печатает...</div>

          <div v-else-if="stage === 'welcome'" class="welcome-box">
            <button
              type="button"
              class="cta-btn"
              :disabled="saving"
              @click="handleStart"
            >
              <span>Далее</span>
              <span>🎄</span>
            </button>
          </div>

          <div v-else-if="activeQuestion" class="options-list">
            <button
              v-for="opt in activeQuestion.options"
              :key="opt.key"
              type="button"
              class="option-btn"
              :disabled="saving"
              @click="handleOptionPick(opt)"
            >
              <span class="option-key">{{ opt.key }}</span>
              <span class="option-label">{{ opt.text }}</span>
              <span class="option-emoji">{{ opt.emoji }}</span>
            </button>
          </div>

          <div v-else class="done-banner">
            <div class="done-title">🎄 Все ответы отправлены Тайному Пагасяну</div>
            <div class="done-sub">С наступающим Новым годом! ✨</div>
          </div>
        </footer>
      </template>
    </div>
  </main>
</template>

<style scoped>
:global(html:has(.santa-page)),
:global(body:has(.santa-page)) {
  background: #071b15;
  color: #fffbeb;
  overscroll-behavior-y: none;
}

@keyframes twinkleA {
  0%, 100% { opacity: 0.45; transform: scale(0.92); }
  50% { opacity: 1; transform: scale(1.08); }
}

@keyframes twinkleB {
  0%, 100% { opacity: 1; transform: scale(1.06); }
  50% { opacity: 0.4; transform: scale(0.9); }
}

@keyframes msgSlideIn {
  from { opacity: 0; transform: translateY(10px) scale(0.98); }
  to { opacity: 1; transform: translateY(0) scale(1); }
}

@keyframes pulseDot {
  0%, 80%, 100% { opacity: 0.3; transform: translateY(0); }
  40% { opacity: 1; transform: translateY(-3px); }
}

@keyframes shimmerBtn {
  0% { background-position: 0% 50%; }
  50% { background-position: 100% 50%; }
  100% { background-position: 0% 50%; }
}

.santa-page {
  min-height: 100vh;
  min-height: 100dvh;
  width: 100%;
  display: flex;
  justify-content: center;
  background:
    radial-gradient(circle at 18% 12%, rgba(239, 68, 68, 0.2), transparent 44%),
    radial-gradient(circle at 84% 18%, rgba(251, 191, 36, 0.18), transparent 46%),
    radial-gradient(circle at 50% 92%, rgba(16, 185, 129, 0.2), transparent 55%),
    linear-gradient(180deg, #071b15 0%, #0b261e 52%, #081520 100%);
}

.santa-shell {
  position: relative;
  width: 100%;
  max-width: 440px;
  height: 100vh;
  height: 100dvh;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  padding-top: env(safe-area-inset-top, 0px);
}

@media (min-width: 520px) {
  .santa-page {
    align-items: center;
    padding: 16px;
  }

  .santa-shell {
    height: min(820px, calc(100dvh - 32px));
    border-radius: 30px;
    border: 1px solid rgba(253, 224, 71, 0.22);
    box-shadow: 0 24px 60px rgba(0, 0, 0, 0.55);
    background:
      radial-gradient(circle at 16% 12%, rgba(239, 68, 68, 0.22), transparent 44%),
      radial-gradient(circle at 86% 18%, rgba(251, 191, 36, 0.2), transparent 46%),
      radial-gradient(circle at 50% 92%, rgba(16, 185, 129, 0.22), transparent 55%),
      linear-gradient(180deg, #071b15 0%, #0b261e 50%, #081520 100%);
  }
}

.snow-canvas {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  pointer-events: none;
  z-index: 1;
}

.garland {
  position: relative;
  z-index: 2;
  width: 100%;
  height: 30px;
  pointer-events: none;
  flex-shrink: 0;
}

.garland svg {
  width: 100%;
  height: 100%;
  overflow: visible;
}

.bulb-a { animation: twinkleA 2.4s ease-in-out infinite; transform-box: fill-box; transform-origin: center; }
.bulb-b { animation: twinkleB 2.8s ease-in-out infinite; transform-box: fill-box; transform-origin: center; }
.bulb-c { animation: twinkleA 3.2s ease-in-out infinite 0.7s; transform-box: fill-box; transform-origin: center; }

.frosted-header {
  position: relative;
  z-index: 2;
  margin: 2px 14px 0;
  padding: 10px 14px;
  border-radius: 18px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  background: rgba(255, 255, 255, 0.08);
  backdrop-filter: blur(14px);
  -webkit-backdrop-filter: blur(14px);
  border: 1px solid rgba(253, 224, 71, 0.24);
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.22);
  flex-shrink: 0;
}

.header-left {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}

.santa-avatar {
  position: relative;
  width: 40px;
  height: 40px;
  border-radius: 999px;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 20px;
  flex-shrink: 0;
  background: radial-gradient(circle at 30% 30%, #ef4444, #991b1b);
  box-shadow: 0 0 0 2px rgba(253, 224, 71, 0.55), 0 4px 12px rgba(220, 38, 38, 0.4);
}

.online-dot {
  position: absolute;
  right: -1px;
  bottom: -1px;
  width: 12px;
  height: 12px;
  border-radius: 999px;
  background: #4ade80;
  border: 2px solid #092019;
}

.owner-icon {
  width: 38px;
  height: 38px;
  border-radius: 12px;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 18px;
  flex-shrink: 0;
  background: rgba(251, 191, 36, 0.18);
  border: 1px solid rgba(251, 191, 36, 0.4);
}

.header-title {
  margin: 0;
  font-size: 15px;
  font-weight: 700;
  line-height: 1.25;
  color: #fef3c7;
}

.header-sub {
  margin: 1px 0 0;
  font-size: 12px;
  line-height: 1.2;
  color: rgba(254, 243, 199, 0.68);
}

.status-pill {
  padding: 5px 10px;
  border-radius: 999px;
  font-size: 12px;
  font-weight: 600;
  white-space: nowrap;
  background: rgba(251, 191, 36, 0.16);
  color: #fde68a;
  border: 1px solid rgba(251, 191, 36, 0.34);
}

.status-pill[data-tone='idle'] {
  background: rgba(255, 255, 255, 0.09);
  border-color: rgba(255, 255, 255, 0.18);
}

.status-pill[data-tone='done'] {
  background: rgba(16, 185, 129, 0.24);
  color: #86efac;
  border-color: rgba(74, 222, 128, 0.4);
}

.back-pill {
  padding: 6px 12px;
  border-radius: 999px;
  font-size: 12.5px;
  font-weight: 600;
  white-space: nowrap;
  cursor: pointer;
  background: rgba(251, 191, 36, 0.16);
  color: #fde68a;
  border: 1px solid rgba(251, 191, 36, 0.38);
  transition: background 0.15s ease, border-color 0.15s ease, transform 0.1s ease, opacity 0.15s ease;
  -webkit-tap-highlight-color: transparent;
}

@media (hover: hover) {
  .back-pill:hover:not(:disabled) {
    background: rgba(251, 191, 36, 0.26);
    border-color: rgba(253, 224, 71, 0.6);
  }
}

.back-pill:active:not(:disabled) {
  transform: scale(0.96);
  background: rgba(251, 191, 36, 0.3);
}

.back-pill:disabled {
  opacity: 0.6;
  cursor: default;
}

.progress-track {
  position: relative;
  z-index: 2;
  margin: 8px 20px 0;
  height: 4px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.09);
  overflow: hidden;
  flex-shrink: 0;
}

.progress-fill {
  height: 100%;
  border-radius: 999px;
  background: linear-gradient(90deg, #f59e0b, #fde047, #ef4444);
  transition: width 0.45s ease;
}

.chat-feed {
  position: relative;
  z-index: 2;
  flex: 1;
  overflow-y: auto;
  padding: 14px 14px 16px;
  display: flex;
  flex-direction: column;
  gap: 12px;
  -webkit-overflow-scrolling: touch;
}

.chat-feed::-webkit-scrollbar,
.owner-feed::-webkit-scrollbar {
  width: 4px;
}

.chat-feed::-webkit-scrollbar-thumb,
.owner-feed::-webkit-scrollbar-thumb {
  background: rgba(253, 224, 71, 0.22);
  border-radius: 999px;
}

.msg-row {
  display: flex;
  align-items: flex-end;
  gap: 8px;
  animation: msgSlideIn 0.28s cubic-bezier(0.22, 1, 0.36, 1) forwards;
}

.msg-row.from-user {
  justify-content: flex-end;
}

.mini-avatar {
  width: 28px;
  height: 28px;
  border-radius: 999px;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 14px;
  flex-shrink: 0;
  background: rgba(220, 38, 38, 0.35);
  border: 1px solid rgba(253, 224, 71, 0.35);
}

.bot-bubble {
  max-width: 84%;
  padding: 10px 14px;
  border-radius: 18px 18px 18px 4px;
  background: rgba(255, 255, 255, 0.1);
  backdrop-filter: blur(10px);
  -webkit-backdrop-filter: blur(10px);
  border: 1px solid rgba(253, 224, 71, 0.22);
  color: #fffbeb;
  box-shadow: 0 6px 18px rgba(0, 0, 0, 0.18);
}

.bubble-badge {
  font-size: 12px;
  font-weight: 600;
  color: #fde047;
  margin-bottom: 3px;
}

.bubble-text {
  font-size: 14.5px;
  line-height: 1.45;
}

.user-bubble {
  max-width: 82%;
  padding: 9px 14px;
  border-radius: 18px 18px 4px 18px;
  font-size: 14px;
  font-weight: 500;
  line-height: 1.4;
  color: #fffbeb;
  background: linear-gradient(135deg, rgba(220, 38, 38, 0.88), rgba(180, 83, 9, 0.9));
  border: 1px solid rgba(253, 224, 71, 0.4);
  box-shadow: 0 6px 16px rgba(185, 28, 28, 0.28);
}

.typing-bubble {
  padding: 11px 14px;
  border-radius: 18px 18px 18px 4px;
  display: flex;
  align-items: center;
  gap: 5px;
  background: rgba(255, 255, 255, 0.09);
  border: 1px solid rgba(253, 224, 71, 0.18);
}

.dot {
  width: 6px;
  height: 6px;
  border-radius: 999px;
  background: #fde68a;
}

.dot-1 { animation: pulseDot 1.2s infinite 0s; }
.dot-2 { animation: pulseDot 1.2s infinite 0.2s; }
.dot-3 { animation: pulseDot 1.2s infinite 0.4s; }

.action-tray {
  position: relative;
  z-index: 2;
  padding: 10px 14px calc(14px + env(safe-area-inset-bottom, 0px));
  background: linear-gradient(
    180deg,
    rgba(8, 21, 32, 0) 0%,
    rgba(7, 22, 18, 0.92) 24%,
    rgba(7, 22, 18, 0.98) 100%
  );
  flex-shrink: 0;
}

.tray-hint {
  padding: 12px 0;
  text-align: center;
  font-size: 12.5px;
  color: rgba(254, 243, 199, 0.62);
}

.welcome-box {
  padding: 10px;
  border-radius: 18px;
  background: rgba(255, 255, 255, 0.06);
  border: 1px solid rgba(253, 224, 71, 0.18);
}

.cta-btn {
  width: 100%;
  padding: 14px 20px;
  border: none;
  border-radius: 14px;
  font-size: 15px;
  font-weight: 700;
  letter-spacing: 0.01em;
  color: #fffbeb;
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  background: linear-gradient(120deg, #dc2626, #ea580c, #d97706, #dc2626);
  background-size: 220% 220%;
  animation: shimmerBtn 4.5s ease infinite;
  box-shadow: 0 8px 24px -4px rgba(220, 38, 38, 0.55), inset 0 1px 0 rgba(255, 255, 255, 0.35);
  transition: transform 0.12s ease, opacity 0.15s ease;
  -webkit-tap-highlight-color: transparent;
}

.cta-btn:active:not(:disabled) {
  transform: scale(0.98);
}

.cta-btn:disabled {
  opacity: 0.65;
  cursor: default;
}

.options-list {
  display: flex;
  flex-direction: column;
  gap: 7px;
}

.option-btn {
  width: 100%;
  text-align: left;
  padding: 10px 12px;
  border-radius: 14px;
  font-size: 13.5px;
  font-weight: 500;
  color: #fffbeb;
  background: rgba(255, 255, 255, 0.09);
  backdrop-filter: blur(8px);
  -webkit-backdrop-filter: blur(8px);
  border: 1px solid rgba(253, 224, 71, 0.22);
  display: flex;
  align-items: center;
  gap: 10px;
  cursor: pointer;
  transition: background 0.15s ease, border-color 0.15s ease, transform 0.1s ease;
  -webkit-tap-highlight-color: transparent;
}

@media (hover: hover) {
  .option-btn:hover:not(:disabled) {
    background: rgba(251, 191, 36, 0.18);
    border-color: rgba(253, 224, 71, 0.55);
  }
}

.option-btn:active:not(:disabled) {
  transform: scale(0.985);
  background: rgba(251, 191, 36, 0.22);
  border-color: rgba(253, 224, 71, 0.6);
}

.option-btn:disabled {
  opacity: 0.65;
  cursor: default;
}

.option-key {
  width: 25px;
  height: 25px;
  border-radius: 8px;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 12px;
  font-weight: 700;
  flex-shrink: 0;
  background: rgba(251, 191, 36, 0.2);
  color: #fde047;
  border: 1px solid rgba(251, 191, 36, 0.36);
}

.option-label {
  flex: 1;
  line-height: 1.3;
}

.option-emoji {
  font-size: 16px;
  flex-shrink: 0;
}

.done-banner {
  padding: 12px 14px;
  border-radius: 16px;
  text-align: center;
  background: rgba(16, 185, 129, 0.15);
  border: 1px solid rgba(74, 222, 128, 0.35);
}

.done-title {
  font-size: 13px;
  font-weight: 600;
  color: #bbf7d0;
}

.done-sub {
  margin-top: 2px;
  font-size: 12px;
  color: rgba(255, 251, 235, 0.7);
}

.error-banner {
  margin: 0 0 8px;
  padding: 8px 12px;
  border-radius: 12px;
  font-size: 12.5px;
  text-align: center;
  color: #fecaca;
  background: rgba(185, 28, 28, 0.35);
  border: 1px solid rgba(248, 113, 113, 0.45);
}

/* Owner Secret Dashboard */
.owner-feed {
  position: relative;
  z-index: 2;
  flex: 1;
  overflow-y: auto;
  padding: 12px 14px;
  display: flex;
  flex-direction: column;
  gap: 10px;
  -webkit-overflow-scrolling: touch;
}

.updated-time {
  margin: 0;
  font-size: 12px;
  color: rgba(254, 243, 199, 0.58);
  text-align: right;
}

.answer-card {
  padding: 12px 14px;
  border-radius: 16px;
  background: rgba(255, 255, 255, 0.05);
  border: 1px dashed rgba(255, 255, 255, 0.16);
}

.answer-card.answered {
  background: rgba(251, 191, 36, 0.12);
  border: 1px solid rgba(253, 224, 71, 0.36);
  animation: msgSlideIn 0.25s ease forwards;
}

.answer-card-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 12px;
  color: rgba(254, 243, 199, 0.68);
}

.picked-mark {
  color: #86efac;
  font-weight: 600;
}

.answer-question {
  margin: 4px 0 6px;
  font-size: 12.5px;
  color: rgba(255, 251, 235, 0.72);
}

.answer-value {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 14px;
  font-weight: 600;
  color: #fffbeb;
}

.answer-empty {
  font-size: 12.5px;
  font-style: italic;
  color: rgba(255, 251, 235, 0.38);
}

.owner-footer {
  position: relative;
  z-index: 2;
  padding: 8px 14px calc(14px + env(safe-area-inset-bottom, 0px));
  display: flex;
  flex-direction: column;
  gap: 8px;
  flex-shrink: 0;
}

.gold-btn {
  width: 100%;
  padding: 11px 16px;
  border-radius: 13px;
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
  color: #fde68a;
  background: rgba(251, 191, 36, 0.18);
  border: 1px solid rgba(251, 191, 36, 0.38);
  -webkit-tap-highlight-color: transparent;
}

.gold-btn:active {
  transform: scale(0.985);
}

.ghost-reset-btn {
  width: 100%;
  padding: 9px 14px;
  border-radius: 12px;
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  color: rgba(254, 243, 199, 0.65);
  background: rgba(255, 255, 255, 0.05);
  border: 1px solid rgba(255, 255, 255, 0.12);
  -webkit-tap-highlight-color: transparent;
}

.center-notice {
  position: relative;
  z-index: 2;
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding: 24px;
  text-align: center;
}

.notice-title {
  margin: 0 0 6px;
  font-size: 16px;
  font-weight: 700;
  color: #fde68a;
}

.notice-sub {
  margin: 0;
  font-size: 13px;
  color: rgba(255, 251, 235, 0.7);
}
</style>
