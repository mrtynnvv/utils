export interface MileagePoint {
  date: string
  recordedAt: string
  odometer: number
}

export const IDEAL_ANNUAL_KM = 15_000
export const MAX_ANNUAL_KM = 33_333
export const PURCHASED_AT = '2025-12-29T09:00:00.000Z'
export const mileageTargets = [
  { key: 'ideal', label: 'Идеал', annual: IDEAL_ANNUAL_KM },
  { key: 'maximum', label: 'Максимум', annual: MAX_ANNUAL_KM },
]

const purchasedAt = Date.parse(PURCHASED_AT)
const dayLength = 86_400_000
const dateFormat = new Intl.DateTimeFormat('sv-SE', {
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
})
const timestampFormat = new Intl.DateTimeFormat('ru-RU', {
  day: 'numeric', month: 'long', year: 'numeric',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
})

export function mileageDate(date: Date): string {
  return dateFormat.format(date)
}

export function formatMileageTimestamp(recordedAt: string): string {
  return timestampFormat.format(new Date(recordedAt))
}

export function elapsedDaysSincePurchase(recordedAt: string): number {
  return Math.max(0, (Date.parse(recordedAt) - purchasedAt) / dayLength)
}

export function annualMileage(odometer: number, recordedAt: string): number {
  const days = elapsedDaysSincePurchase(recordedAt)
  return days > 0 ? odometer / days * 365 : 0
}

export function annualMileageBetween(previous: MileagePoint | undefined, current: MileagePoint): number | null {
  if (!previous) return null
  const minutes = (Date.parse(current.recordedAt) - Date.parse(previous.recordedAt)) / 60_000
  return minutes > 0 ? (current.odometer - previous.odometer) / minutes * 525_600 : null
}

// Day 4 after the Unix epoch is Monday, 1970-01-05.
const monday = 4
const periods = {
  day: { days: 1, anchor: 0 },
  threeDays: { days: 3, anchor: 0 },
  week: { days: 7, anchor: monday },
  twoWeeks: { days: 14, anchor: monday },
  threeWeeks: { days: 21, anchor: monday },
  month: { months: 1 },
  twoMonths: { months: 2 },
  quarter: { months: 3 },
  fourMonths: { months: 4 },
  halfYear: { months: 6 },
  year: { months: 12 },
} as const

export type MileageScale = keyof typeof periods
export type MileageMode = 'interval' | 'sincePurchase'

export function mileagePeriod(date: string, scale: MileageScale) {
  const length = periods[scale]
  if ('days' in length) return Math.floor((Date.parse(date) / dayLength - length.anchor) / length.days)
  const year = Number(date.slice(0, 4))
  const month = Number(date.slice(5, 7)) - 1
  return Math.floor((year * 12 + month) / length.months)
}

export function mileagePeriodStart(period: number, scale: MileageScale): string {
  const length = periods[scale]
  if ('days' in length) {
    return new Date((period * length.days + length.anchor) * dayLength).toISOString().slice(0, 10)
  }
  const month = period * length.months
  const year = Math.floor(month / 12)
  return String(year).padStart(4, '0') + '-' + String(month % 12 + 1).padStart(2, '0') + '-01'
}

export function mileageSeries(
  points: readonly MileagePoint[], scale: MileageScale, start: string, end: string, mode: MileageMode = 'interval',
) {
  const ordered = [...points].sort((a, b) => Date.parse(a.recordedAt) - Date.parse(b.recordedAt))
  const selected: { point: MileagePoint; period: number }[] = []
  let previous = ordered[0]
  for (const point of ordered) {
    const date = mileageDate(new Date(point.recordedAt))
    if (date < start) {
      previous = point
      continue
    }
    if (date > end) break
    const period = mileagePeriod(date, scale)
    const last = selected[selected.length - 1]
    if (scale !== 'day' && last?.period === period) {
      last.point = point
    } else {
      selected.push({ point, period })
    }
  }

  const series = []
  for (const { point, period } of selected) {
    const annual = mode === 'sincePurchase'
      ? annualMileage(point.odometer, point.recordedAt)
      : annualMileageBetween(previous, point)
    if (previous && annual !== null) {
      series.push({
        period,
        from: mode === 'sincePurchase' ? PURCHASED_AT : previous.recordedAt,
        recordedAt: point.recordedAt,
        instant: Date.parse(point.recordedAt),
        annual,
      })
    }
    previous = point
  }
  return series
}
