export const DAY_MS = 86_400_000
export const LOAN_DAYS = 14
export const DAILY_FINE = 500
export const ROLES = { student: 'Estudiante', librarian: 'Bibliotecario', admin: 'Administrador' }
export const STATES = {
  requested: 'Pendiente', reserved: 'En espera', active: 'En préstamo',
  returned: 'Devuelto', rejected: 'Rechazado', cancelled: 'Cancelado'
}

export function loanDeadline(approvedMs) {
  return approvedMs + LOAN_DAYS * DAY_MS
}

export function lateDays(approvedMs, nowMs) {
  return Math.max(0, Math.ceil((nowMs - loanDeadline(approvedMs)) / DAY_MS))
}

export function normalize(value) {
  return String(value).normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().trim()
}

export function isbnValue(value) {
  return String(value).toUpperCase().replace(/[\s-]/g, '')
}

export function searchBooks(items, text, availability) {
  const term = normalize(text)
  const isbnTerm = isbnValue(text)
  return items.filter(item => {
    const matches = !term || [item.title, item.author].some(value => normalize(value).includes(term))
      || (isbnTerm && item.id.includes(isbnTerm))
    if (!matches) return false
    if (availability === 'archived') return item.archived
    if (item.archived) return false
    if (availability === 'available') return item.available > 0
    if (availability === 'unavailable') return item.available === 0
    return true
  })
}
