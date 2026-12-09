<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, shallowRef } from 'vue'
import MileageChart from './MileageChart.vue'
import {
  IDEAL_ANNUAL_KM, MAX_ANNUAL_KM, PURCHASED_AT, annualMileage, elapsedDaysSincePurchase,
  formatMileageTimestamp, mileageDate, type MileagePoint,
} from './mileage'

const SERVICE_APPOINTMENT_LEAD_KM = 500
const BASE_ODOM = 0
const apiUrl = import.meta.env.VITE_MILEAGE_API_URL || '/api/mileage'

interface MileageState {
  points: MileagePoint[]
  nextServiceOdometer: number
  nextServiceDate: string | null
}

type Action = 'load' | 'odometer' | 'service'

const saved = shallowRef<MileageState>()
const points = computed(() => saved.value?.points ?? [])
const latest = computed(() => points.value[points.value.length - 1])
const odometer = ref<number | ''>('')
const serviceDraft = ref<number | ''>()
const serviceOdometer = computed({
  get: () => serviceDraft.value ?? saved.value?.nextServiceOdometer ?? '',
  set: (value: number | '') => { serviceDraft.value = value },
})
const dateDraft = ref<string>()
const serviceDate = computed({
  get: () => dateDraft.value ?? saved.value?.nextServiceDate ?? '',
  set: (value: string) => { dateDraft.value = value },
})

const now = ref(new Date())
const today = computed(() => mileageDate(now.value))
const reading = computed(() => odometer.value === ''
  ? latest.value
  : { odometer: odometer.value, recordedAt: now.value.toISOString() })
const pending = ref<Action | null>(null)
const error = ref('')
const confirmation = ref('')
let request: AbortController | undefined
let timerId: number | undefined

const canSaveReading = computed(() =>
  typeof odometer.value === 'number' && Number.isSafeInteger(odometer.value) && odometer.value >= 0,
)
const serviceChanges = computed(() => {
  const changes: Partial<Pick<MileageState, 'nextServiceOdometer' | 'nextServiceDate'>> = {}
  const km = serviceOdometer.value
  if (!saved.value || typeof km !== 'number' || !Number.isSafeInteger(km) || km <= 0) return changes
  if (km !== saved.value.nextServiceOdometer) changes.nextServiceOdometer = km
  const deadline = serviceDate.value || null
  if (deadline !== (saved.value.nextServiceDate ?? null)) changes.nextServiceDate = deadline
  return changes
})
const canSaveService = computed(() => Object.keys(serviceChanges.value).length > 0)

async function sync(action: Action) {
  if (pending.value) return
  if (action === 'odometer' && (!saved.value || !canSaveReading.value)) return
  if (action === 'service' && !canSaveService.value) return

  pending.value = action
  error.value = ''
  confirmation.value = ''
  const controller = new AbortController()
  request = controller
  const timeout = window.setTimeout(() => controller.abort(), 12_000)
  const loading = action === 'load'
  const failure = loading ? 'Не удалось загрузить данные пробега.' : 'Не удалось сохранить изменения.'
  try {
    const response = await fetch(apiUrl, {
      method: loading ? 'GET' : 'PUT',
      headers: loading ? undefined : { 'Content-Type': 'application/json' },
      body: loading ? undefined : JSON.stringify(
        action === 'odometer' ? { odometer: odometer.value } : serviceChanges.value,
      ),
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
    if (action === 'odometer') {
      odometer.value = ''
      confirmation.value = 'Показание сохранено.'
    } else if (action === 'service') {
      serviceDraft.value = undefined
      dateDraft.value = undefined
      confirmation.value = 'Следующее ТО сохранено.'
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
  void sync('load')
  timerId = window.setInterval(() => (now.value = new Date()), 60_000)
})

onUnmounted(() => {
  window.clearInterval(timerId)
  request?.abort()
})

const readingTime = computed(() => reading.value?.recordedAt ?? now.value.toISOString())
const readingDate = computed(() => mileageDate(new Date(readingTime.value)))
const elapsedDays = computed(() => elapsedDaysSincePurchase(readingTime.value))
const deltaKm = computed(() => (reading.value?.odometer ?? BASE_ODOM) - BASE_ODOM)
const annualized = computed(() => annualMileage(Math.max(0, deltaKm.value), readingTime.value))
const avgPerDay = computed(() => annualized.value / 365)

const idealPerDay = computed<number>(() => IDEAL_ANNUAL_KM / 365)

const idealPerMonth = computed<number>(() => IDEAL_ANNUAL_KM / 12)

const idealOdom = computed<number>(() => {
  return BASE_ODOM + idealPerDay.value * elapsedDays.value
})

const idealDiffKm = computed<number>(() => (reading.value?.odometer ?? BASE_ODOM) - idealOdom.value)

const idealDiffAbsKm = computed<number>(() => Math.abs(idealDiffKm.value))

const idealRestDays = computed<number>(() => {
  if (idealDiffKm.value <= 0) return 0
  return Math.ceil(idealDiffKm.value / idealPerDay.value)
})

const idealDiffLabel = computed<string>(() => {
  if (idealDiffKm.value > 0) return 'Выше плана'
  if (idealDiffKm.value < 0) return 'Ниже плана'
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

  const date = new Date(Date.parse(readingTime.value) + kmLeft / daily * 86_400_000)
  return Number.isFinite(date.getTime()) ? date : null
}

function forecastDateText(targetOdom: number | '' | null): string {
  const kmLeft = typeof targetOdom === 'number' && reading.value
    ? targetOdom - reading.value.odometer
    : null
  let forecast: Date | null = null
  if (kmLeft !== null) {
    forecast = kmLeft <= 0 ? new Date(readingTime.value) : forecastDateByKmLeft(kmLeft)
  }
  if (serviceDate.value && (!forecast || serviceDate.value <= mileageDate(forecast))) {
    return fmtDate(serviceDate.value) + (serviceDate.value < today.value ? ' · срок прошёл' : '')
  }
  if (kmLeft === null) return '—'
  if (kmLeft < 0) return 'уже пройдено'
  if (kmLeft === 0) return readingDate.value === today.value ? 'сегодня' : fmtDate(readingDate.value)
  return forecast ? fmtDate(mileageDate(forecast)) : 'недостаточно данных'
}

function fmt(n: number): string {
  return new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 0 }).format(n)
}

function fmt1(n: number): string {
  return new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 1 }).format(n)
}

function fmtDate(calendarDate: string): string {
  const parts = new Intl.DateTimeFormat('ru-RU', {
    timeZone: 'UTC',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).formatToParts(new Date(calendarDate))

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

      <form class="fields" @submit.prevent="sync('odometer')" @input="confirmation = ''">
        <label class="field">
          <span class="label">Текущий пробег, км</span>
          <input
            v-model.number="odometer"
            class="input"
            type="number"
            inputmode="numeric"
            min="0"
            required
            autocomplete="off"
            :readonly="pending === 'odometer'"
            placeholder="Введите текущий пробег"
          />
        </label>
        <button class="save" type="submit" :disabled="!!pending || !saved || !canSaveReading">
          {{ pending === 'odometer' ? 'Сохранение…' : 'Сохранить пробег' }}
        </button>
        <p v-if="latest" class="last-reading">
          Последнее показание: {{ fmt(latest.odometer) }} км · {{ formatMileageTimestamp(latest.recordedAt) }}
        </p>
      </form>

      <form class="fields" @submit.prevent="sync('service')" @input="confirmation = ''">
        <label class="field">
          <span class="label">Пробег следующего ТО, км</span>
          <input
            v-model.number="serviceOdometer"
            class="input"
            type="number"
            inputmode="numeric"
            min="1"
            required
            :readonly="pending === 'service'"
          />
        </label>
        <label class="field">
          <span class="label">Крайняя дата следующего ТО</span>
          <input
            v-model="serviceDate"
            class="input"
            type="date"
            max="9999-12-31"
            :readonly="pending === 'service'"
          />
        </label>
        <button class="save" type="submit" :disabled="!!pending || !saved || !canSaveService">
          {{ pending === 'service' ? 'Сохранение…' : 'Сохранить ТО' }}
        </button>
      </form>
      <p class="feedback" :class="{ warn: error }" role="status">
        {{ error || confirmation || (pending === 'load' ? 'Загрузка…' : '') }}
      </p>
      <button v-if="!saved && error" class="save" type="button" @click="sync('load')">
        Повторить загрузку
      </button>

      <div v-if="reading" class="meta">
        <div>Точка отсчёта: {{ formatMileageTimestamp(PURCHASED_AT) }} — {{ fmt(BASE_ODOM) }} км</div>
        <div>Прошло дней: {{ fmt1(elapsedDays) }}</div>
        <div>
          Идеал: {{ fmt(IDEAL_ANNUAL_KM) }} км/год ({{ fmt(idealPerMonth) }} км/мес,
          {{ fmt1(idealPerDay) }} км/день)
        </div>
        <div>Максимум: {{ fmt(MAX_ANNUAL_KM) }} км/год</div>
        <div>По плану на {{ readingDate === today ? 'сегодня' : fmtDate(readingDate) }}: {{ fmt(idealOdom) }} км</div>
        <div :class="{ warn: annualized > MAX_ANNUAL_KM }">
          {{ idealDiffLabel }}<template v-if="idealDiffKm !== 0">: {{ fmt(idealDiffAbsKm) }} км</template>
          <template v-if="idealRestDays > 0"> (не ездить {{ idealRestDays }} дней)</template>
        </div>
        <div v-if="deltaKm < 0" class="warn">Текущий пробег меньше точки отсчёта</div>
      </div>

      <div v-if="reading" class="result">
        <div class="value">{{ fmt(annualized) }}</div>
        <div class="suffix">км/год</div>
      </div>

      <div v-if="reading" class="sub">Среднесуточный: {{ fmt1(avgPerDay) }} км/день</div>

      <div class="dates">
        <div class="date-row">
          <div class="date-label">Планируемая дата посещения ДЦ</div>
          <div class="date-value">{{ plannedVisitDate }}</div>
          <div class="date-note">Рекомендуемый пробег: {{ appointmentOdometer === null ? '—' : fmt(appointmentOdometer) }} км</div>
        </div>

        <div class="date-row date-row_danger">
          <div class="date-label">Крайняя дата ТО</div>
          <div class="date-value">{{ latestVisitDate }}</div>
          <div class="date-note">Предельный пробег: {{ serviceOdometer === '' ? '—' : fmt(serviceOdometer) }} км</div>
        </div>
      </div>

      <MileageChart :points="points" :today="today" />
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

.last-reading {
  color: #666;
  font-size: 13px;
  margin: 0;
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
