import {
  collection, doc, documentId, getDocsFromServer, limit, orderBy, query, runTransaction,
  serverTimestamp, setDoc, startAfter, where
} from 'firebase/firestore'
import { DAILY_FINE, isbnValue, lateDays } from './model.js'

export function library(db) {
  function reference(group, id) { return doc(db, group, id) }

  async function list(group, ...filters) {
    const results = []
    let cursor
    while (true) {
      const page = await getDocsFromServer(query(collection(db, group), ...filters,
        orderBy(documentId()), ...(cursor ? [startAfter(cursor)] : []), limit(100)))
      results.push(...page.docs.map(row => ({ id: row.id, ...row.data() })))
      if (page.size < 100) return results
      cursor = page.docs.at(-1)
    }
  }

  async function saveBook(values, existing) {
    const id = existing?.id ?? isbnValue(values.isbn)
    if (!/^([0-9]{9}[0-9X]|[0-9]{13})$/.test(id)) throw new Error('Ingresa un ISBN de 10 o 13 caracteres.')
    const total = Number(values.total)
    const title = values.title.trim()
    const author = values.author.trim()
    if (!title || !author || !Number.isInteger(total) || total < 0 || total > 500) {
      throw new Error('Completa los datos. La cantidad debe estar entre 0 y 500.')
    }
    const target = reference('books', id)
    return runTransaction(db, async tx => {
      const snap = await tx.get(target)
      if (snap.exists() && !existing) throw new Error('Ya existe un libro con ese ISBN.')
      if (!snap.exists() && existing) throw new Error('El libro ya no está en el catálogo.')
      if (!snap.exists()) {
        tx.set(target, { title, author, total, available: total, archived: false, lastOrder: '', movedAt: null })
        return
      }
      const current = snap.data()
      const out = current.total - current.available
      if (total < out) throw new Error('La cantidad debe cubrir los ejemplares en préstamo.')
      tx.update(target, { title, author, total, available: total - out })
    })
  }

  function archiveBook(id, archived) {
    const target = reference('books', id)
    return runTransaction(db, async tx => {
      const item = (await tx.get(target)).data()
      if (!item) throw new Error('No se encontró el libro.')
      if (archived && item.total !== item.available) throw new Error('Hay ejemplares en préstamo.')
      tx.update(target, { archived })
    })
  }

  async function requestBook(uid, isbn, action) {
    const target = reference('orders', uid + '~' + isbn)
    return runTransaction(db, async tx => {
      const current = (await tx.get(target)).data()
      const item = (await tx.get(reference('books', isbn))).data()
      if (!item || item.archived) throw new Error('El libro ya no está disponible en el catálogo.')
      if (current && ['requested', 'reserved', 'active'].includes(current.state)) {
        throw new Error('Ya tienes una solicitud, reserva o préstamo para este título.')
      }
      if (current?.state === 'returned' && current.fine > 0 && !current.paidAt) {
        throw new Error('Este título tiene una multa pendiente.')
      }
      const state = item.available > 0 ? 'requested' : 'reserved'
      if (state !== action) throw new Error('La disponibilidad cambió. Actualiza el catálogo y vuelve a intentarlo.')
      tx.set(target, {
        uid, isbn, state, requestedAt: serverTimestamp(), changedAt: serverTimestamp(),
        approvedAt: null, returnedAt: null, daysLate: 0, fine: 0, paidAt: null, handledBy: ''
      })
    })
  }

  function processOrder(id, userId, action) {
    const target = reference('orders', id)
    return runTransaction(db, async tx => {
      const current = (await tx.get(target)).data()
      if (!current) throw new Error('No se encontró la solicitud.')
      const changes = { changedAt: serverTimestamp() }
      if (action === 'cancelled' || action === 'rejected' || action === 'active') {
        if (!['requested', 'reserved'].includes(current.state)) throw new Error('La solicitud ya fue procesada.')
        changes.state = action
      } else if (action === 'returned') {
        if (current.state !== 'active') throw new Error('El préstamo ya no está activo.')
        changes.state = action
        changes.daysLate = lateDays(current.approvedAt.toMillis(), Date.now())
        changes.fine = changes.daysLate * DAILY_FINE
        changes.returnedAt = serverTimestamp()
      } else if (action === 'paid') {
        if (current.state !== 'returned' || current.fine === 0 || current.paidAt) {
          throw new Error('El préstamo no tiene una multa pendiente.')
        }
        changes.paidAt = serverTimestamp()
      } else {
        throw new Error('Acción desconocida.')
      }
      if (action !== 'cancelled') changes.handledBy = userId
      if (action === 'active' || action === 'returned') {
        const bookRef = reference('books', current.isbn)
        const item = (await tx.get(bookRef)).data()
        if (!item || item.archived) throw new Error('El título está retirado del catálogo.')
        if (action === 'active') {
          if (item.available <= 0) throw new Error('No quedan ejemplares disponibles.')
          changes.approvedAt = serverTimestamp()
        }
        tx.update(bookRef, {
          available: item.available + (action === 'active' ? -1 : 1),
          lastOrder: id, movedAt: serverTimestamp()
        })
      }
      tx.update(target, changes)
    })
  }

  return {
    books: (role) => role === 'student' ? list('books', where('archived', '==', false)) : list('books'),
    orders: (uid) => uid ? list('orders', where('uid', '==', uid)) : list('orders'),
    profiles: () => list('profiles'),
    saveBook, archiveBook, requestBook, processOrder,
    saveProfile: (id, values) => setDoc(reference('profiles', id), values)
  }
}
