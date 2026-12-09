<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, shallowRef } from 'vue'
import MileageChart from './MileageChart.vue'
import { annualMileage, elapsedDaysSincePurchase, mileageDate, type MileagePoint } from './mileage'

const DEFAULT_NEXT_SERVICE_ODOM = 29263
const SERVICE_APPOINTMENT_LEAD_KM = 500
const IDEAL_ANNUAL_KM = 33333
const BASE_ODOM = 0
const apiUrl = import.meta.env.VITE_MILEAGE_API_URL || '/api/mileage'

interface MileageState {
  points: MileagePoint[]
  nextServiceOdometer: number
}

type MileageUpdate = { odometer?: number; nextServiceOdometer?: number }

const saved = shallowRef<MileageState>()
const points = computed(() => saved.value?.points ?? [])
const latest = computed(() => points.value[points.value.length - 1])
const odometerDraft = ref<number | ''>()
const serviceDraft = ref<number | ''>()
const odometer = computed({
  get: () => odometerDraft.value ?? latest.value?.odometer ?? BASE_ODOM,
  set: (value: number | '') => { odometerDraft.value = value },
})
const serviceOdometer = computed({
  get: () => serviceDraft.value ?? saved.value?.nextServiceOdometer ?? DEFAULT_NEXT_SERVICE_ODOM,
  set: (value: number | '') => { serviceDraft.value = value },
})

const now = ref(new Date())
const today = computed(() => mileageDate(now.value))
const pending = ref<'load' | 'save' | null>(null)
const error = ref('')
const confirmed = ref(false)
let request: AbortController | undefined
let timerId: number | undefined

const changes = computed(() => {
  const update: MileageUpdate = {}
  if (serviceOdometer.value !== '' && serviceOdometer.value !== saved.value?.nextServiceOdometer) {
    update.nextServiceOdometer = serviceOdometer.value
  }
  const recordToday = latest.value?.date !== today.value &&
    (odometerDraft.value !== undefined || update.nextServiceOdometer === undefined)
  if (odometer.value !== '' && (odometer.value !== (latest.value?.odometer ?? BASE_ODOM) || recordToday)) {
    update.odometer = odometer.value
  }
  return update
})

async function sync(update?: MileageUpdate) {
  if (pending.value || (update && !Object.keys(update).length)) return
  pending.value = update ? 'save' : 'load'
  error.value = ''
  confirmed.value = false
  const controller = new AbortController()
  request = controller
  const timeout = window.setTimeout(() => controller.abort(), 12_000)
  const failure = update ? 'Не удалось сохранить изменения.' : 'Не удалось загрузить данные пробега.'
  try {
    const response = await fetch(apiUrl, {
      method: update ? 'PUT' : 'GET',
      headers: update ? { 'Content-Type': 'application/json' } : undefined,
      body: update ? JSON.stringify(update) : undefined,
      signal: controller.signal,
    })
    if (!response.ok) {
      const body = await response.json().catch(() => null)
      error.value = typeof body?.message === 'string' ? body.message : failure
      return
    }
    const state: MileageState = await response.json()
    if (!Array.isArray(state.points) || !Number.isSafeInteger(state.nextServiceOdometer)) {
      throw new Error()
    }
    saved.value = state
    if (update) {
      odometerDraft.value = undefined
      serviceDraft.value = undefined
      confirmed.value = true
    }
  } catch {
    error.value = failure
  } finally {
    window.clearTimeout(timeout)
    pending.value = null
    request = undefined
  }
}

onMounted(() => {
  void sync()
  timerId = window.setInterval(() => (now.value = new Date()), 60_000)
})

onUnmounted(() => {
  window.clearInterval(timerId)
  request?.abort()
})

const elapsedDays = computed(() => elapsedDaysSincePurchase(today.value))
const deltaKm = computed(() => Number(odometer.value) - BASE_ODOM)
const annualized = computed(() => annualMileage(Math.max(0, deltaKm.value), today.value))
const avgPerDay = computed(() => annualized.value / 365)

const idealPerDay = computed<number>(() => IDEAL_ANNUAL_KM / 365)

const idealPerMonth = computed<number>(() => IDEAL_ANNUAL_KM / 12)

const idealOdomToday = computed<number>(() => {
  return BASE_ODOM + idealPerDay.value * elapsedDays.value
})

const idealDiffKm = computed<number>(() => Number(odometer.value) - idealOdomToday.value)

const idealDiffAbsKm = computed<number>(() => Math.abs(idealDiffKm.value))

const idealRestDays = computed<number>(() => {
  if (idealDiffKm.value <= 0) return 0
  return Math.ceil(idealDiffKm.value / idealPerDay.value)
})

const idealDiffLabel = computed<string>(() => {
  if (idealDiffKm.value > 0) return 'Перепробег'
  if (idealDiffKm.value < 0) return 'Недопробег'
  return 'Идёшь ровно по плану'
})

const appointmentOdometer = computed(() =>
  serviceOdometer.value === '' ? null : serviceOdometer.value - SERVICE_APPOINTMENT_LEAD_KM,
)
const plannedVisitDate = computed(() => forecastDateText(appointmentOdometer.value))
const latestVisitDate = computed(() => forecastDateText(serviceOdometer.value))

function forecastDateByKmLeft(kmLeft: number): Date | null {
  const daily = avgPerDay.value
  if (daily <= 0 || kmLeft <= 0) return null

  const daysLeft = kmLeft / daily
  const date = new Date(today.value)
  date.setUTCDate(date.getUTCDate() + Math.ceil(daysLeft))
  return Number.isFinite(date.getTime()) ? date : null
}

function forecastDateText(targetOdom: number | '' | null): string {
  if (targetOdom === '' || targetOdom === null || odometer.value === '') return '—'
  const kmLeft = targetOdom - odometer.value
  if (kmLeft < 0) return 'уже пройдено'
  if (kmLeft === 0) return 'сегодня'

  const date = forecastDateByKmLeft(kmLeft)
  return date ? fmtDate(date) : 'недостаточно данных'
}

function fmt(n: number): string {
  return new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 0 }).format(n)
}

function fmt1(n: number): string {
  return new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 1 }).format(n)
}

function fmtDate(d: Date): string {
  const parts = new Intl.DateTimeFormat('ru-RU', {
    timeZone: 'Europe/Kirov',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).formatToParts(d)

  const day = parts.find((part) => part.type === 'day')?.value
  const month = parts.find((part) => part.type === 'month')?.value
  const year = parts.find((part) => part.type === 'year')?.value

  return [day, month, year].filter(Boolean).join(' ')
}
</script>

<template>
  <main class="main">
    <div class="panel">
      <h1 class="title">Годовой пробег</h1>

      <form class="fields" @submit.prevent="sync(saved ? changes : undefined)" @input="confirmed = false">
        <label class="field">
          <span class="label">Текущий пробег, км</span>
          <input
            v-model.number="odometer"
            class="input"
            type="number"
            inputmode="numeric"
            min="0"
            required
            :readonly="pending === 'save'"
            placeholder="Введите текущий пробег"
          />
        </label>
        <label class="field">
          <span class="label">Пробег следующего ТО, км</span>
          <input
            v-model.number="serviceOdometer"
            class="input"
            type="number"
            inputmode="numeric"
            min="1"
            required
            :readonly="pending === 'save'"
          />
        </label>
        <button
          class="save"
          type="submit"
          :formnovalidate="!saved"
          :disabled="!!pending || (!!saved && !Object.keys(changes).length)"
        >
          {{ pending === 'load' ? 'Загрузка…' : pending === 'save' ? 'Сохранение…' : saved ? 'Сохранить' : 'Повторить загрузку' }}
        </button>
        <p class="feedback" :class="{ warn: error }" role="status">{{ error || (confirmed ? 'Сохранено.' : '') }}</p>
      </form>

      <div class="meta">
        <div>Точка отсчёта: 29 декабря 2025 — {{ fmt(BASE_ODOM) }} км</div>
        <div>Прошло дней: {{ fmt1(elapsedDays) }}</div>
        <div>
          Идеал: {{ fmt(IDEAL_ANNUAL_KM) }} км/год ({{ fmt(idealPerMonth) }} км/мес,
          {{ fmt1(idealPerDay) }} км/день)
        </div>
        <div>По плану на сегодня: {{ fmt(idealOdomToday) }} км</div>
        <div :class="{ warn: idealDiffKm > 0 }">
          {{ idealDiffLabel }}<template v-if="idealDiffKm !== 0">: {{ fmt(idealDiffAbsKm) }} км</template>
          <template v-if="idealRestDays > 0"> (не ездить {{ idealRestDays }} дней)</template>
        </div>
        <div v-if="deltaKm < 0" class="warn">Текущий пробег меньше точки отсчёта</div>
      </div>

      <div class="result">
        <div class="value">{{ fmt(annualized) }}</div>
        <div class="suffix">км/год</div>
      </div>

      <div class="sub">Среднесуточный: {{ fmt1(avgPerDay) }} км/день</div>

      <div class="dates">
        <div class="date-row">
          <div class="date-label">Планируемая дата посещения ДЦ</div>
          <div class="date-value">{{ plannedVisitDate }}</div>
          <div class="date-note">на пробеге {{ appointmentOdometer === null ? '—' : fmt(appointmentOdometer) }} км</div>
        </div>

        <div class="date-row date-row_danger">
          <div class="date-label">Крайняя планируемая дата</div>
          <div class="date-value">{{ latestVisitDate }}</div>
          <div class="date-note">красная зона {{ serviceOdometer === '' ? '—' : fmt(serviceOdometer) }} км</div>
        </div>
      </div>

      <MileageChart :points="points" />
    </div>
  </main>
</template>

<style scoped>
.main {
  background-color: #fff;
  display: grid;
  min-height: 100vh;
  min-height: 100dvh;
  padding-block: 16px;
  place-items: center;
}

.panel {
  background: #fff;
  border: 1px solid #eee;
  border-radius: 16px;
  box-shadow: 0 8px 20px rgb(0 0 0 / 6%);
  display: grid;
  gap: 16px;
  padding: 20px 24px;
  width: min(560px, 92vw);
}

.title {
  margin: 0;
  font-size: 20px;
  font-weight: 700;
}

.fields {
  display: grid;
  gap: 12px;
}

.field {
  display: grid;
  gap: 6px;
}

.label {
  color: #666;
  font-size: 13px;
}

.input {
  appearance: none;
  background: #fafafa;
  border: 1px solid #ddd;
  border-radius: 12px;
  font-size: 18px;
  min-width: 0;
  padding: 12px 14px;
}

.input:focus-visible,
.save:focus-visible {
  outline: 2px solid #555;
  outline-offset: 2px;
}

.save {
  background: #222;
  border: 0;
  border-radius: 12px;
  color: white;
  cursor: pointer;
  justify-self: start;
  padding: 9px 18px;
}

.save:disabled {
  background: #666;
  cursor: default;
}

.feedback {
  font-size: 14px;
  margin: 0;
}

.feedback:empty {
  display: none;
}

.meta {
  color: #444;
  display: grid;
  font-size: 14px;
  gap: 4px;
}

.warn {
  color: #b30000;
}

.result {
  align-items: baseline;
  display: flex;
  gap: 10px;
  justify-content: center;
  margin-top: 6px;
}

.value {
  font-size: 56px;
  font-weight: 800;
  line-height: 1;
}

.suffix {
  color: #666;
  font-weight: 600;
}

.sub {
  color: #666;
  font-size: 14px;
  text-align: center;
}

.dates {
  display: grid;
  gap: 12px;
}

.date-row {
  background: #fafafa;
  border: 1px solid #eee;
  border-radius: 12px;
  display: grid;
  gap: 6px;
  padding: 14px;
}

.date-row_danger {
  border-color: #f0c8c8;
}

.date-row_danger .date-value {
  color: #b30000;
}

.date-label {
  color: #666;
  font-size: 13px;
}

.date-value {
  color: #111;
  font-size: 28px;
  font-weight: 700;
  line-height: 1.1;
}

.date-note {
  color: #666;
  font-size: 13px;
}
</style>
