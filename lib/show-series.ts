function validDate(value: string) {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value)) &&
    new Date(value).toISOString().slice(0, 10) === value
}

export function monthOffset(date: string, months: number) {
  const [year, month, day] = date.split('-').map(Number)
  const last = new Date(Date.UTC(year, month + months, 0))
  last.setUTCDate(Math.min(day, last.getUTCDate()))
  return last.toISOString().slice(0, 10)
}

export function showDates(form: FormData) {
  const first = String(form.get('date') ?? '')
  if (!validDate(first)) throw new Error('Choose a valid show date.')
  const mode = form.get('repeat') ?? 'once'
  if (mode === 'once') return [first]
  if (mode === 'custom') {
    const dates = [...new Set([first, ...form.getAll('extra_date').map(String)])].sort()
    if (dates.length < 2 || dates.length > 52 || !dates.every(validDate)) throw new Error('Choose 2 to 52 different dates.')
    return dates
  }
  const count = Number(form.get('count'))
  if (!['weekly', 'monthly'].includes(String(mode)) || !Number.isInteger(count) || count < 2 || count > 52) {
    throw new Error('Choose between 2 and 52 shows.')
  }
  return Array.from({ length: count }, (_, i) => mode === 'weekly'
    ? new Date(Date.parse(first) + i * 7 * 86400000).toISOString().slice(0, 10)
    : monthOffset(first, i))
}

export function showSlugBase(title: string, city?: string | null) {
  return [title, city].filter(Boolean).join('-').toLowerCase()
    .replaceAll('æ', 'ae').replaceAll('ø', 'o').replaceAll('å', 'a')
    .normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'show'
}
