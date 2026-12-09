export interface MileagePoint {
  date: string
  odometer: number
}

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

export function monthlyAnnualMileage(points: readonly MileagePoint[]) {
  const latest = new Map<string, MileagePoint>()
  for (const point of points) {
    const month = point.date.slice(0, 7)
    const previous = latest.get(month)
    if (!previous || point.date > previous.date) latest.set(month, point)
  }

  return Array.from(latest.values())
    .sort((a, b) => a.date.localeCompare(b.date))
    .map(({ date, odometer }) => ({ date, odometer, annual: annualMileage(odometer, date) }))
}
