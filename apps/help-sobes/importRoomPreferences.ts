// An old Calorielly bookmark can carry this browser's room identity on its first visit.
export function importRoomPreferences() {
  const fields = new URLSearchParams(location.hash.slice(1))
  if (fields.get('calorielly-room') !== '1') return
  const anchor = fields.get('anchor') || ''
  history.replaceState(
    history.state,
    '',
    location.pathname +
      location.search +
      (anchor.startsWith('#') ? anchor : ''),
  )

  if (
    !document.referrer ||
    new URL(document.referrer).origin !== 'https://calorielly.ru'
  )
    return
  function importValue(key: string, valid: (value: string) => boolean) {
    const value = fields.get(key)
    if (
      value &&
      value.length <= 100 &&
      valid(value) &&
      localStorage.getItem(key) === null
    )
      localStorage.setItem(key, value)
  }
  importValue('help-sobes.author', (value) =>
    /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value),
  )
  importValue(
    'help-sobes.theme',
    (value) => value === 'light' || value === 'dark',
  )
  importValue(
    'help-sobes.broadcast-height',
    (value) => /^\d{1,5}$/.test(value) && Number(value) > 0,
  )
  importValue('help-sobes.split-v2', (value) => {
    try {
      const marks: unknown = JSON.parse(value)
      return (
        Array.isArray(marks) &&
        marks.length === 2 &&
        marks.every(
          (mark) => Number.isFinite(mark) && mark >= 0 && mark <= 100,
        ) &&
        marks[0] <= marks[1]
      )
    } catch {
      return false
    }
  })
}
