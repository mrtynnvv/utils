<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'
import {
  MAX_ANNUAL_KM, annualMileageBetween, formatMileageTimestamp, mileageDate, mileagePeriod, mileagePeriodStart,
  mileageSeries, mileageTargets, type MileageMode, type MileagePoint, type MileageScale,
} from './mileage'

const props = defineProps<{ points: MileagePoint[]; today: string }>()
const readings = computed(() => {
  const ordered = [...props.points].sort((a, b) => Date.parse(a.recordedAt) - Date.parse(b.recordedAt))
  return ordered.map((point, index) => ({ ...point, annual: annualMileageBetween(ordered[index - 1], point) }))
})
const modes: { type: MileageMode; label: string }[] = [
  { type: 'interval', label: 'Между замерами' },
  { type: 'sincePurchase', label: 'С покупки' },
]
const mode = ref<MileageMode>('interval')
const scales: { type: MileageScale; label: string; visiblePeriods?: number; monthsBack?: number }[] = [
  { type: 'day', label: 'По замерам', visiblePeriods: 31 },
  { type: 'threeDays', label: 'По 3 дня', visiblePeriods: 17 },
  { type: 'week', label: 'По неделям', visiblePeriods: 12 },
  { type: 'twoWeeks', label: 'По 2 недели', visiblePeriods: 10 },
  { type: 'threeWeeks', label: 'По 3 недели', visiblePeriods: 11 },
  { type: 'month', label: 'По месяцам', monthsBack: 12 },
  { type: 'twoMonths', label: 'По 2 месяца', monthsBack: 18 },
  { type: 'quarter', label: 'По кварталам', monthsBack: 24 },
  { type: 'fourMonths', label: 'По 4 месяца', monthsBack: 36 },
  { type: 'halfYear', label: 'По полугодиям', monthsBack: 48 },
  { type: 'year', label: 'По годам' },
]
const zoom = ref(scales.findIndex(({ type }) => type === 'month'))
const scale = computed(() => scales[zoom.value]!)
function monthsBefore(date: string, months: number) {
  const end = new Date(date)
  const start = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth() - months + 1, 0))
  start.setUTCDate(Math.min(end.getUTCDate(), start.getUTCDate()))
  return start.toISOString().slice(0, 10)
}
const range = computed(() => {
  const earliest = readings.value[0]
  const latest = readings.value[readings.value.length - 1]
  const first = earliest ? mileageDate(new Date(earliest.recordedAt)) : props.today
  const last = latest ? mileageDate(new Date(latest.recordedAt)) : props.today
  const { type, visiblePeriods, monthsBack } = scale.value
  if (visiblePeriods) {
    const windowStart = mileagePeriodStart(mileagePeriod(last, type) - visiblePeriods + 1, type)
    return { start: first < windowStart ? first : windowStart, end: last }
  }
  if (!monthsBack) return { start: first, end: last }
  const yearStart = monthsBefore(props.today, 12)
  const earliestStart = first < yearStart ? first : yearStart
  const start = monthsBack === 12 ? yearStart : monthsBefore(props.today, monthsBack)
  return { start: start > earliestStart ? start : earliestStart, end: props.today }
})
const firstPeriod = computed(() => mileagePeriod(range.value.start, scale.value.type))
const periodCount = computed(() => mileagePeriod(range.value.end, scale.value.type) - firstPeriod.value + 1)
const entries = computed(() => mileageSeries(readings.value, scale.value.type, range.value.start, range.value.end, mode.value))
const halfScale = computed(() => {
  const halfPeak = Math.max(MAX_ANNUAL_KM, ...entries.value.map(({ annual }) => annual)) / 2
  const unit = 10 ** Math.floor(Math.log10(halfPeak))
  return Math.ceil(halfPeak / unit) * unit
})
function position(period: number) {
  return (period - firstPeriod.value + 0.5) / periodCount.value * 100 + '%'
}
const timeRange = computed(() => {
  const start = Date.parse(range.value.start + 'T00:00:00')
  const end = new Date(range.value.end + 'T00:00:00')
  end.setDate(end.getDate() + 1)
  return { start, duration: end.getTime() - start }
})
function timePosition(instant: number) {
  return (instant - timeRange.value.start) / timeRange.value.duration * 100 + '%'
}
function annualPosition(annual: number) {
  return (1 - annual / (halfScale.value * 2)) * 100 + '%'
}
const markers = computed(() => entries.value.map(({ period, from, recordedAt, instant, annual }) => ({
  recordedAt,
  x: scale.value.type === 'day' ? timePosition(instant) : position(period),
  y: annualPosition(annual),
  label: formatMileageTimestamp(from) + ' – ' + formatMileageTimestamp(recordedAt) + ': ' + km.format(annual) + ' км/год',
})))

const monthNames = ['янв', 'фев', 'мар', 'апр', 'май', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек']
const shortDay = new Intl.DateTimeFormat('ru-RU', { day: '2-digit', month: '2-digit', timeZone: 'UTC' })
const shortDate = new Intl.DateTimeFormat('ru-RU', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'UTC' })
const km = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 0 })
function axisTick(period: number) {
  const type = scale.value.type
  const date = new Date(mileagePeriodStart(period, type))
  const year = date.getUTCFullYear()
  if (type === 'day') {
    const localNoon = new Date(year, date.getUTCMonth(), date.getUTCDate(), 12)
    return { period, x: timePosition(localNoon.getTime()), text: shortDay.format(date), year }
  }
  const x = position(period)
  if (scale.value.visiblePeriods) return { period, x, text: shortDay.format(date), year }
  if (type === 'year') return { period, x, text: String(year) }
  const month = date.getUTCMonth()
  if (type === 'quarter') return { period, x, text: (month / 3 + 1) + ' кв.', year }
  if (type === 'halfYear') return { period, x, text: (month / 6 + 1) + ' пол.', year }
  return { period, x, text: monthNames[month], year }
}
const ticks = computed(() => {
  const count = periodCount.value
  const step = scale.value.visiblePeriods ? Math.ceil(scale.value.visiblePeriods / 6) : Math.ceil(count / 13)
  const last = firstPeriod.value + count - 1
  const periods = [firstPeriod.value]
  for (let period = firstPeriod.value + step; period <= last - step / 2; period += step) periods.push(period)
  if (last !== firstPeriod.value) periods.push(last)
  return periods.map(axisTick)
})

const scrollArea = ref<HTMLElement | null>(null)
const plotWidth = computed(() => scale.value.visiblePeriods
  ? Math.max(1, periodCount.value / scale.value.visiblePeriods) : 1)
const scrollFraction = ref(1)
function readScrollPosition() {
  const area = scrollArea.value
  if (area && area.scrollWidth > area.clientWidth) {
    scrollFraction.value = Math.max(0, Math.min(1, area.scrollLeft / (area.scrollWidth - area.clientWidth)))
  }
}
const visibleRange = computed(() => {
  const { type, visiblePeriods } = scale.value
  if (!visiblePeriods || plotWidth.value <= 1) return range.value
  const first = Date.parse(mileagePeriodStart(firstPeriod.value, type))
  const periodLength = Date.parse(mileagePeriodStart(firstPeriod.value + 1, type)) - first
  const left = first + (periodCount.value - visiblePeriods) * scrollFraction.value * periodLength
  const start = new Date(left).toISOString().slice(0, 10)
  const end = new Date(left + visiblePeriods * periodLength - 1).toISOString().slice(0, 10)
  return { start: start < range.value.start ? range.value.start : start, end: end > range.value.end ? range.value.end : end }
})
async function changeZoom(step: number) {
  const area = scrollArea.value
  const atEnd = !area || area.scrollWidth - area.scrollLeft - area.clientWidth <= 2
  const center = area?.scrollWidth ? (area.scrollLeft + area.clientWidth / 2) / area.scrollWidth : 1
  zoom.value += step
  await nextTick()
  if (area) {
    area.scrollLeft = atEnd ? area.scrollWidth : center * area.scrollWidth - area.clientWidth / 2
    readScrollPosition()
  }
}
</script>

<template>
  <section v-if="readings.length" class="chart" aria-labelledby="mileage-chart-title">
    <header>
      <h2 id="mileage-chart-title">Годовой темп</h2>
      <div class="zoom" role="group" aria-label="Масштаб графика">
        <button type="button" aria-label="Отдалить" :disabled="zoom === scales.length - 1" @click="changeZoom(1)">−</button>
        <button type="button" aria-label="Приблизить" :disabled="zoom === 0" @click="changeZoom(-1)">+</button>
      </div>
    </header>

    <div class="modes" role="group" aria-label="Расчёт годового темпа">
      <button
        v-for="option in modes" :key="option.type" type="button"
        :aria-pressed="mode === option.type" @click="mode = option.type"
      >{{ option.label }}</button>
    </div>

    <div class="caption" aria-live="polite">
      {{ scale.label }} · {{ shortDate.format(new Date(visibleRange.start)) }} – {{ shortDate.format(new Date(visibleRange.end)) }}
    </div>
    <div class="graph">
      <span class="unit" aria-hidden="true">км/год</span>
      <div class="scale" aria-hidden="true">
        <span>{{ km.format(halfScale * 2) }}</span>
        <span>{{ km.format(halfScale) }}</span>
        <span>0</span>
      </div>
      <div
        ref="scrollArea"
        class="scroll-area"
        @scroll.passive="readScrollPosition"
        :role="plotWidth > 1 ? 'region' : undefined"
        :tabindex="plotWidth > 1 ? 0 : undefined"
        :aria-label="plotWidth > 1 ? 'График по датам, горизонтальная прокрутка' : undefined"
      >
        <div class="timeline" :style="{ width: plotWidth * 100 + '%' }">
          <svg class="plot" role="group" :aria-label="mode === 'interval' ? 'Темп между замерами, км/год' : 'Средний темп с покупки, км/год'">
            <line
              v-for="target in mileageTargets"
              :key="target.key"
              class="guide"
              :class="target.key"
              aria-hidden="true"
              x1="0%" x2="100%"
              :y1="annualPosition(target.annual)"
              :y2="annualPosition(target.annual)"
            />
            <line
              v-for="(point, index) in markers.slice(1)"
              :key="point.recordedAt"
              class="series"
              aria-hidden="true"
              :x1="markers[index]!.x"
              :y1="markers[index]!.y"
              :x2="point.x"
              :y2="point.y"
            />
            <circle
              v-for="point in markers" :key="point.recordedAt"
              :cx="point.x" :cy="point.y" r="3.5" role="img" :aria-label="point.label"
            >
              <title>{{ point.label }}</title>
            </circle>
          </svg>
          <div class="ticks" :class="{ detailed: scale.visiblePeriods, sparse: !scale.visiblePeriods && ticks.length > 8 }" aria-hidden="true">
            <span v-for="(tick, index) in ticks" :key="tick.period" :style="{ left: tick.x }">
              {{ tick.text }}
              <small v-if="tick.year && (index === 0 || index === ticks.length - 1 || tick.year !== ticks[index - 1]?.year)">
                {{ tick.year }}
              </small>
            </span>
          </div>
        </div>
      </div>
    </div>
    <div class="legend">
      <span v-for="target in mileageTargets" :key="target.key">
        <svg width="24" height="6" aria-hidden="true" focusable="false">
          <line class="guide" :class="target.key" x1="0" x2="24" y1="3" y2="3" />
        </svg>
        {{ target.label }} {{ km.format(target.annual) }} км/год
      </span>
    </div>
    <div v-if="!entries.length" class="caption">{{ mode === 'interval' ? 'Для расчёта темпа за этот период нужны два замера.' : 'За этот период нет замеров.' }}</div>

    <details>
      <summary>Значения по датам</summary>
      <table aria-label="Показания одометра и темп с предыдущего замера">
        <thead>
          <tr>
            <th scope="col">Дата и время</th>
            <th scope="col">Пробег, км</th>
            <th scope="col">Темп с прошлого замера, км/год</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="point in readings" :key="point.recordedAt">
            <td><time :datetime="point.recordedAt">{{ formatMileageTimestamp(point.recordedAt) }}</time></td>
            <td>{{ km.format(point.odometer) }}</td>
            <td>{{ point.annual === null ? '—' : km.format(point.annual) }}</td>
          </tr>
        </tbody>
      </table>
    </details>
  </section>
</template>

<style scoped>
.chart {
  border-top: 1px solid #eee;
  display: grid;
  gap: 12px;
  min-width: 0;
  padding-top: 16px;
}
header {
  align-items: center;
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  justify-content: space-between;
}
h2 {
  font-size: 16px;
  margin: 0;
}
.zoom, .modes {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.zoom button, .modes button {
  background: #fafafa;
  border: 1px solid #ddd;
  border-radius: 8px;
  color: inherit;
  cursor: pointer;
  padding: 4px 10px;
}
.modes button[aria-pressed="true"] {
  background: #222;
  border-color: #222;
  color: #fff;
}
.zoom button:disabled {
  color: #999;
  cursor: default;
}
.zoom button:focus-visible, .modes button:focus-visible {
  outline: 2px solid #505d70;
  outline-offset: 2px;
}
.caption {
  color: #555;
  font-size: 13px;
}
.graph {
  color: #555;
  display: grid;
  font-size: 12px;
  gap: 6px 8px;
  grid-template-columns: max-content minmax(0, 1fr);
}
.unit {
  grid-column: 1 / -1;
}
.scale {
  align-items: flex-end;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  height: 112px;
  line-height: 0;
  margin-top: 4px;
}
.scroll-area {
  min-width: 0;
  overflow-x: auto;
}
.timeline {
  padding: 4px 4px 0;
}
.plot {
  background: linear-gradient(#eee, #eee) center / 100% 1px no-repeat;
  border-block: 1px solid #ddd;
  color: #505d70;
  display: block;
  height: 112px;
  overflow: visible;
  width: 100%;
}
.series {
  stroke: currentColor;
  stroke-width: 2;
}
.guide {
  stroke-width: 1.5;
}
.ideal {
  stroke: #287342;
  stroke-dasharray: 8 4;
}
.maximum {
  stroke: #b33232;
  stroke-dasharray: 2 3;
}
.plot circle {
  fill: currentColor;
}
.legend {
  color: #444;
  display: flex;
  flex-wrap: wrap;
  font-size: 12px;
  gap: 4px 16px;
}
.legend span {
  align-items: center;
  display: inline-flex;
  gap: 5px;
}
.ticks {
  font-size: 11px;
  height: 38px;
  margin-top: 5px;
  position: relative;
}
.ticks span {
  position: absolute;
  text-align: center;
  transform: translateX(-50%);
  white-space: nowrap;
}
.ticks.detailed span:first-child {
  transform: none;
}
.ticks.detailed span:last-child {
  transform: translateX(-100%);
}
.ticks small {
  display: block;
  font-size: inherit;
}
details {
  color: #444;
  font-size: 13px;
}
summary {
  cursor: pointer;
}
table {
  border-collapse: collapse;
  font-variant-numeric: tabular-nums;
  margin-top: 8px;
  width: 100%;
}
td, th {
  border-bottom: 1px solid #eee;
  padding: 3px 0;
  text-align: right;
}
td:first-child, th:first-child {
  text-align: left;
}
@media (max-width: 450px) {
  .ticks.sparse span:first-child {
    transform: none;
  }
  .ticks.sparse span:last-child {
    transform: translateX(-100%);
  }
  .ticks.sparse span:nth-child(even):not(:last-child) {
    visibility: hidden;
  }
}
</style>
