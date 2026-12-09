export interface MileagePoint {
  date: string
  recordedAt: string
  odometer: number
}

export const IDEAL_ANNUAL_KM = 15_000
export const MAX_ANNUAL_KM = 33_333
export const PURCHASED_AT = '2025-12-29T09:00:00.000Z'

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
  const measurements = []
  for (const point of points) {
    const instant = Date.parse(point.recordedAt)
    const date = mileageDate(new Date(instant))
    if (date < start || date > end) continue
    measurements.push({
      period: mileagePeriod(date, scale),
      recordedAt: point.recordedAt,
      instant,
      annual: annualMileage(point.odometer, point.recordedAt),
    })
  }
  measurements.sort((a, b) => a.instant - b.instant)
  if (scale === 'day') return measurements
  const latest = new Map<number, typeof measurements[number]>()
  for (const entry of measurements) latest.set(entry.period, entry)
  return Array.from(latest.values())
}
