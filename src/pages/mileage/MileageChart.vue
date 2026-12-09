<script setup lang="ts">
import { computed, ref } from 'vue'
import { monthlyAnnualMileage, type MileagePoint } from './mileage'

const props = defineProps<{ points: MileagePoint[] }>()
const monthly = computed(() => monthlyAnnualMileage(props.points))
const years = computed(() => [...new Set(monthly.value.map(({ date }) => date.slice(0, 4)))])
const selected = ref('')
const year = computed(() => years.value.includes(selected.value)
  ? selected.value
  : years.value[years.value.length - 1])
const entries = computed(() => monthly.value.filter(({ date }) => date.slice(0, 4) === year.value))
const halfScale = computed(() => {
  const halfPeak = Math.max(1, ...entries.value.map(({ annual }) => annual / 2))
  const unit = 10 ** Math.floor(Math.log10(halfPeak))
  return Math.ceil(halfPeak / unit) * unit
})

const months = ['янв', 'фев', 'мар', 'апр', 'май', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек']
const km = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 0 })
const day = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'long', timeZone: 'UTC' })
</script>

<template>
  <section v-if="year" class="chart" aria-labelledby="mileage-chart-title">
    <header>
      <h2 id="mileage-chart-title">Годовой пробег по месяцам</h2>
      <div v-if="years.length > 1" class="years" role="group" aria-label="Год графика">
        <button
          v-for="option in years"
          :key="option"
          type="button"
          :aria-pressed="option === year"
          @click="selected = option"
        >{{ option }}</button>
      </div>
      <span v-else>{{ year }}</span>
    </header>

    <div class="graph" aria-hidden="true">
      <span class="unit">км/год</span>
      <div class="scale">
        <span>{{ km.format(halfScale * 2) }}</span>
        <span>{{ km.format(halfScale) }}</span>
        <span>0</span>
      </div>
      <div class="bars">
        <div
          v-for="point in entries"
          :key="point.date"
          class="bar"
          :style="{
            gridColumn: Number(point.date.slice(5, 7)),
            height: (point.annual / (halfScale * 2)) * 100 + '%',
          }"
        ></div>
      </div>
      <div class="months">
        <span v-for="month in months" :key="month">{{ month }}</span>
      </div>
    </div>

    <details>
      <summary>Значения по датам</summary>
      <table :aria-label="'Годовой пробег за ' + year + ' год'">
        <thead>
          <tr>
            <th scope="col">Дата</th>
            <th scope="col">Пробег, км</th>
            <th scope="col">км/год</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="point in entries" :key="point.date">
            <td><time :datetime="point.date">{{ day.format(new Date(point.date)) }}</time></td>
            <td>{{ km.format(point.odometer) }}</td>
            <td>{{ km.format(point.annual) }}</td>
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
.years {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.years button {
  background: #fafafa;
  border: 1px solid #ddd;
  border-radius: 8px;
  color: inherit;
  cursor: pointer;
  padding: 4px 10px;
}
.years button[aria-pressed="true"] {
  background: #505d70;
  border-color: #505d70;
  color: #fff;
}
.years button:focus-visible {
  outline: 2px solid #505d70;
  outline-offset: 2px;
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
  line-height: 0;
}
.bars,
.months {
  display: grid;
  grid-template-columns: repeat(12, minmax(0, 1fr));
}
.bars {
  align-items: end;
  background: linear-gradient(#eee, #eee) center / 100% 1px no-repeat;
  border-block: 1px solid #ddd;
  grid-template-rows: 100%;
  height: 112px;
}
.bar {
  background: #505d70;
  border-radius: 3px 3px 0 0;
  grid-row: 1;
  justify-self: center;
  min-height: 2px;
  width: 62%;
}
.months {
  font-size: 11px;
  grid-column: 2;
  text-align: center;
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
  .months span:nth-child(even):not(:last-child) {
    visibility: hidden;
  }
}
</style>
