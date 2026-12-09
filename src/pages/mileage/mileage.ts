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

export type MileageScale = 'day' | 'month' | 'quarter' | 'year'

export function mileagePeriod(date: string, scale: MileageScale) {
  if (scale === 'day') return Date.parse(date) / dayLength
  const year = Number(date.slice(0, 4))
  const month = Number(date.slice(5, 7)) - 1
  if (scale === 'year') return year
  if (scale === 'quarter') return year * 4 + Math.floor(month / 3)
  return year * 12 + month
}

export function mileageSeries(points: readonly MileagePoint[], scale: MileageScale, start: string, end: string) {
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
    const annual = annualMileageBetween(previous, point)
    if (previous && annual !== null) {
      series.push({
        period,
        from: previous.recordedAt,
        recordedAt: point.recordedAt,
        instant: Date.parse(point.recordedAt),
        annual,
      })
    }
    previous = point
  }
  return series
}
