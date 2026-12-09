export interface MileagePoint {
  date: string
  odometer: number
}

export const IDEAL_ANNUAL_KM = 15_000
export const MAX_ANNUAL_KM = 33_333

const purchaseDay = Date.parse('2025-12-29')
const dayLength = 86_400_000
const dateFormat = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Europe/Kirov',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
})

export function mileageDate(date: Date): string {
  return dateFormat.format(date)
}

export function elapsedDaysSincePurchase(date: string): number {
  return Math.max(0, (Date.parse(date) - purchaseDay) / dayLength)
}

export function annualMileage(odometer: number, date: string): number {
  const days = elapsedDaysSincePurchase(date)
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
  const latest = new Map<number, MileagePoint>()
  for (const point of points) {
    if (point.date < start || point.date > end) continue
    const period = mileagePeriod(point.date, scale)
    const previous = latest.get(period)
    if (!previous || point.date > previous.date) latest.set(period, point)
  }

  return Array.from(latest)
    .sort(([a], [b]) => a - b)
    .map(([period, { date, odometer }]) => ({ period, date, annual: annualMileage(odometer, date) }))
}
