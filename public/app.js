import { initializeApp } from 'firebase/app'
import {
  browserSessionPersistence, connectAuthEmulator, initializeAuth, onAuthStateChanged, sendPasswordResetEmail,
  signInWithEmailAndPassword, signOut
} from 'firebase/auth'
import { connectFirestoreEmulator, doc, getFirestore, onSnapshot } from 'firebase/firestore'
import { firebaseEnvironment } from './config.js'
import { library } from './data.js'
import { loanDeadline, normalize, ROLES, searchBooks, STATES } from './model.js'

const local = firebaseEnvironment.mode === 'emulator' && new URLSearchParams(location.search).get('modo') !== 'nube'
const firebaseApp = initializeApp(local
  ? { projectId: firebaseEnvironment.emulatorProject, apiKey: 'demo-local-api-key' }
  : firebaseEnvironment.web)
const auth = initializeAuth(firebaseApp, { persistence: browserSessionPersistence })
const db = getFirestore(firebaseApp)
if (local) {
  connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true })
  connectFirestoreEmulator(db, '127.0.0.1', 8080)
}
const api = library(db)
const el = id => document.getElementById(id)
const views = {
  student: [
    ['catalog', 'Catálogo', 'Catálogo de libros', 'Búsqueda y pedido de material bibliográfico'],
    ['loans', 'Mis préstamos', 'Mis préstamos', 'Solicitudes, vencimientos y multas'],
    ['reservations', 'Mis reservas', 'Mis reservas', 'Material en lista de espera'],
    ['notifications', 'Notificaciones', 'Notificaciones', 'Último estado de tus solicitudes']
  ],
  librarian: [
    ['catalog', 'Gestionar catálogo', 'Gestión de libros', 'Administración del material bibliográfico'],
    ['loans', 'Préstamos', 'Préstamos', 'Aprueba o rechaza las solicitudes pendientes'],
    ['returns', 'Devoluciones', 'Devoluciones', 'Registra devoluciones y pagos de multas'],
    ['reservations', 'Reservas', 'Reservas', 'Gestiona las reservas cuando haya ejemplares']
  ],
  admin: [
    ['overview', 'Panel general', 'Panel administrativo', 'Resumen general del sistema bibliotecario'],
    ['users', 'Gestionar usuarios', 'Gestión de usuarios', 'Administra los permisos de las cuentas de demostración'],
    ['reports', 'Reportes', 'Reportes', 'Consulta y descarga el resumen de circulación']
  ]
}
const coverByIsbn = {
  '9788447308229': 'santuario.png',
  '9780451524935': '1984.png',
  '9788420674204': 'metamorfosis.png'
}
const featured = new Map(Object.keys(coverByIsbn).map((isbn, index) => [isbn, index]))
const money = new Intl.NumberFormat('es-CL', { style: 'currency', currency: 'CLP' })
const date = new Intl.DateTimeFormat('es-CL', { dateStyle: 'short', timeStyle: 'short', timeZone: 'America/Santiago' })
let user = null
let profile = null
let desiredRole = null
let unsubscribeProfile
let currentView
let renderVersion = 0
let dialogAction

function node(tag, text, className) {
  const item = document.createElement(tag)
  if (text !== undefined) item.textContent = text
  if (className) item.className = className
  return item
}
function button(label, action, style) {
  const item = node('button', label, style)
  item.type = 'button'
  item.addEventListener('click', action)
  return item
}
function controls(...items) {
  const box = node('div', undefined, 'cell-actions')
  box.append(...items)
  return box
}
function notice(id, message, error = false) {
  const target = el(id)
  target.textContent = message
  target.hidden = !message
  target.classList.toggle('error', error)
}
function errorText(error) {
  const messages = {
    'auth/invalid-credential': 'El correo o la contraseña son incorrectos.',
    'auth/wrong-password': 'El correo o la contraseña son incorrectos.',
    'auth/user-not-found': 'El correo o la contraseña son incorrectos.',
    'auth/user-disabled': 'La cuenta está bloqueada.',
    'auth/too-many-requests': 'Hubo demasiados intentos. Inténtalo más tarde.',
    'auth/network-request-failed': 'Sin conexión con Firebase Authentication. Comprueba que el servicio esté disponible.',
    'permission-denied': 'Firestore rechazó la operación. Verifica el permiso, el estado actual y la hora del equipo.',
    'unavailable': 'Firestore no está disponible. Comprueba la conexión o el emulador.'
  }
  return messages[error.code] ?? (error.code ? 'No se pudo completar la operación. Inténtalo nuevamente.' : error.message)
}
function showDialog(title, body, label, action, style = 'success') {
  el('dialog-title').textContent = title
  el('dialog-body').replaceChildren(...body)
  el('dialog-ok').textContent = label
  el('dialog-ok').className = style
  el('dialog-cancel').hidden = !action
  notice('dialog-error', '')
  dialogAction = action
  if (!el('dialog').open) el('dialog').showModal()
}
function confirmAction(title, body, label, action, result, style) {
  showDialog(title, [node('p', body)], label, async () => {
    await action()
    return result
  }, style)
}
function field(label, input) {
  const result = node('label', label)
  result.append(input)
  return result
}
function input(name, value = '', settings = {}) {
  return Object.assign(node('input'), { name, value, required: true }, settings)
}
function select(name, choices, initial) {
  const item = node('select')
  item.name = name
  for (const [value, text] of choices) {
    const option = node('option', text)
    option.value = value
    item.append(option)
  }
  if (initial !== undefined) item.value = initial
  return item
}
function table(headers, rows, style = '') {
  if (!rows.length) return node('p', 'No hay registros para mostrar.', 'empty')
  const wrapper = node('div', undefined, 'table-wrap')
  const grid = node('table', undefined, style)
  const head = grid.createTHead().insertRow()
  for (const title of headers) {
    const key = node('th', title)
    key.scope = 'col'
    head.append(key)
  }
  const body = grid.createTBody()
  for (const values of rows) {
    const row = body.insertRow()
    for (const value of values) {
      const cell = row.insertCell()
      if (value instanceof Node) cell.append(value)
      else cell.textContent = value
    }
  }
  wrapper.append(grid)
  return wrapper
}
function badge(label, active) {
  return node('span', '● ' + label, active ? 'badge ok' : 'badge')
}
function footer(...actions) {
  const container = node('div', undefined, 'footer-actions')
  container.append(...actions)
  return container
}
function bookDialog(item) {
  const fields = [
    field('Título', input('title', item?.title, { maxLength: 160 })),
    field('Autor', input('author', item?.author, { maxLength: 120 })),
    field('ISBN', input('isbn', item?.id, { readOnly: Boolean(item), maxLength: 24 })),
    field('Cantidad total', input('total', item?.total ?? 1, { type: 'number', min: 0, max: 500, step: 1 }))
  ]
  showDialog(item ? 'Editar libro' : 'Agregar libro', fields, 'Guardar libro', async values => {
    await api.saveBook(values, item)
    return item ? 'Libro actualizado.' : '¡Libro agregado!'
  })
}
function bookAvailability(item) {
  if (item.archived) return badge('Retirado', false)
  return badge(item.available ? 'Disponible' : 'No disponible', item.available > 0)
}
function bookCard(item) {
  const card = node('article', undefined, 'card')
  const cover = coverByIsbn[item.id]
  const picture = cover ? node('img', undefined, 'cover') : node('div', item.title, 'cover cover-placeholder')
  if (cover) {
    picture.src = './assets/' + cover
    picture.alt = ''
    if (cover === 'metamorfosis.png') picture.classList.add('cover-kafka')
  }
  const label = item.available ? 'Solicitar libro' : 'Reservar libro'
  const action = item.available ? 'requested' : 'reserved'
  const message = item.available ? '¡Solicitud enviada!' : '¡Reserva enviada!'
  card.append(picture, node('h2', item.title), node('p', item.author, 'subtle'), bookAvailability(item),
    button(label, () => confirmAction(label, item.title, label, () => api.requestBook(user.uid, item.id, action), message)))
  return card
}
function catalog(items) {
  const staff = profile.role === 'librarian'
  const search = input('search', '', { type: 'search', required: false, placeholder: 'Buscar por título, autor o ISBN…' })
  search.setAttribute('aria-label', 'Buscar por título, autor o ISBN')
  const options = [['all', 'Todo el catálogo'], ['available', 'Disponibles'], ['unavailable', 'Sin stock']]
  if (staff) options.push(['archived', 'Retirados'])
  const availability = select('availability', options)
  availability.setAttribute('aria-label', 'Filtrar por disponibilidad')
  const bar = node('div', undefined, 'toolbar')
  const results = node('div')
  bar.append(search, availability)
  function update() {
    const filtered = searchBooks(items, search.value, availability.value)
    if (staff) {
      results.replaceChildren(table(['Título', 'Autor', 'Estado', 'Stock', 'Acciones'], filtered.map(item => [
        item.title, item.author, bookAvailability(item), item.available + ' / ' + item.total,
        controls(button('Editar', () => bookDialog(item), 'edit'),
          button(item.archived ? 'Restaurar' : 'Retirar', () => {
            const act = item.archived ? 'Restaurar' : 'Retirar'
            confirmAction(act + ' libro', item.title, act, () => api.archiveBook(item.id, !item.archived),
              item.archived ? 'Libro restaurado.' : 'Libro retirado.')
          }))
      ]), 'catalog-table'))
      return
    }
    const grid = node('div', undefined, 'catalog')
    grid.append(...filtered.map(bookCard))
    results.replaceChildren(filtered.length ? grid : node('p', 'No encontramos libros con esos filtros.', 'empty'))
  }
  search.addEventListener('input', update)
  availability.addEventListener('change', update)
  update()
  const extra = staff ? footer(button('+ Agregar libro', () => bookDialog())) : node('div')
  el('content').append(bar, results, extra)
}
function orderAction(order, title, action, label, result, style) {
  return button(label, () => confirmAction(label, title, label, () => api.processOrder(order.id, user.uid, action), result, style), style)
}
function circulation(orders, books, view) {
  const staff = profile.role === 'librarian'
  const titles = Object.fromEntries(books.map(book => [book.id, book.title]))
  let visible = orders
  if (view === 'reservations') visible = orders.filter(item => item.state === 'reserved')
  if (view === 'returns') visible = orders.filter(item => ['active', 'returned'].includes(item.state))
  if (view === 'loans') visible = orders.filter(item => staff ? item.state === 'requested' : item.state !== 'reserved')
  visible = [...visible].sort((a, b) => b.changedAt.toMillis() - a.changedAt.toMillis())
  const headers = staff ? ['Libro', 'UID estudiante', 'Estado', 'Vencimiento', 'Multa', 'Acciones'] : ['Libro', 'Estado', 'Vencimiento', 'Multa', 'Acciones']
  const rows = visible.map(item => {
    const title = titles[item.isbn] ?? item.isbn
    const actions = []
    if (['requested', 'reserved'].includes(item.state)) {
      if (staff) {
        actions.push(orderAction(item, title, 'active', 'Aprobar', '¡Préstamo aprobado!', 'success'),
          orderAction(item, title, 'rejected', 'Rechazar', 'Solicitud rechazada.'))
      } else actions.push(orderAction(item, title, 'cancelled', 'Cancelar solicitud', 'Solicitud cancelada.', 'neutral'))
    }
    if (staff && item.state === 'active') actions.push(orderAction(item, title, 'returned', 'Registrar devolución', 'Devolución registrada.', 'success'))
    if (staff && item.state === 'returned' && item.fine > 0 && !item.paidAt) {
      actions.push(orderAction(item, title + ' · ' + money.format(item.fine), 'paid', 'Registrar pago', 'Pago registrado.', 'success'))
    }
    const fine = item.fine ? money.format(item.fine) + (item.paidAt ? ' · Pagada' : ' · Pendiente') : '—'
    const due = item.approvedAt ? date.format(loanDeadline(item.approvedAt.toMillis())) : '—'
    const state = STATES[item.state]
    return [title, ...(staff ? [item.uid] : []), state, due, fine, actions.length ? controls(...actions) : '—']
  })
  const refresh = () => void render()
  el('content').append(footer(button('Actualizar', refresh, 'neutral')), table(headers, rows))
}
function profileDialog(item) {
  const fields = [
    node('p', 'Usa el UID de una cuenta ficticia creada en Firebase Authentication.'),
    field('UID', input('uid', item?.id, { maxLength: 128, readOnly: Boolean(item), pattern: '[A-Za-z0-9_\\-]{1,128}' })),
    field('Nombre completo', input('name', item?.name, { maxLength: 100 })),
    field('Rol', select('role', [['student', ROLES.student], ['librarian', ROLES.librarian]], item?.role)),
    field('Estado', select('enabled', [['true', 'Activo'], ['false', 'Bloqueado']], String(item?.enabled ?? true)))
  ]
  showDialog(item ? 'Editar perfil' : 'Crear perfil', fields, 'Guardar perfil', async values => {
    const name = values.name.trim()
    if (!name) throw new Error('Ingresa el nombre.')
    await api.saveProfile(values.uid, { name, role: values.role, enabled: values.enabled === 'true' })
    return 'Perfil guardado.'
  })
}
function summary(profiles, orders) {
  return [
    ['Usuarios registrados', profiles.length],
    ['Préstamos activos', orders.filter(row => row.state === 'active').length],
    ['Reservas pendientes', orders.filter(row => row.state === 'reserved').length],
    ['Multas pendientes (CLP)', orders.reduce((sum, row) => sum + (row.paidAt ? 0 : row.fine), 0)]
  ]
}
function metrics(data) {
  const result = node('div', undefined, 'metrics')
  for (const [caption, count] of data) {
    const item = node('div', undefined, 'metric')
    item.append(node('p', caption), node('strong', String(count)))
    result.append(item)
  }
  return result
}
function downloadReport(data) {
  const csv = 'Indicador;Valor\r\n' + data.map(row => row.join(';')).join('\r\n')
  const url = URL.createObjectURL(new Blob(['\ufeff', csv], { type: 'text/csv;charset=utf-8' }))
  const link = node('a')
  link.href = url
  link.download = 'reporte-biblioteca.csv'
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
function administration(profiles, orders, view) {
  const figures = summary(profiles, orders)
  if (view === 'reports') {
    el('content').append(metrics(figures), footer(button('Descargar reporte CSV', () => downloadReport(figures))))
    return
  }
  const search = input('search', '', { type: 'search', required: false, placeholder: 'Buscar usuario o rol…' })
  search.setAttribute('aria-label', 'Buscar usuario o rol')
  const toolbar = node('div', undefined, 'toolbar')
  const rows = node('div')
  toolbar.append(search)
  function update() {
    const filtered = profiles.filter(item => normalize(item.name + ' ' + ROLES[item.role] + ' ' + item.id).includes(normalize(search.value)))
    rows.replaceChildren(table(['Usuario', 'Rol', 'Estado', 'Acciones'], filtered.map(item => [
      item.name, ROLES[item.role], badge(item.enabled ? 'Activo' : 'Bloqueado', item.enabled),
      item.role === 'admin' ? 'Gestionado en Firebase' : controls(button('Editar', () => profileDialog(item), 'edit'))
    ])))
  }
  search.addEventListener('input', update)
  update()
  el('content').append(toolbar)
  if (view === 'overview') el('content').append(metrics(figures.slice(0, 3)))
  el('content').append(rows, footer(button('+ Crear perfil', () => profileDialog()),
    button('Generar reporte', () => downloadReport(figures))))
}

async function render() {
  if (!profile || !user) return
  const version = ++renderVersion
  const role = profile.role
  const view = currentView
  const selected = views[role].find(item => item[0] === view)
  el('page-title').textContent = selected[2]
  el('page-note').textContent = selected[3]
  el('content').replaceChildren(node('p', 'Cargando…', 'empty'))
  try {
    if (role === 'admin') {
      const [people, orders] = await Promise.all([api.profiles(), api.orders()])
      if (version !== renderVersion) return
      el('content').replaceChildren()
      administration(people, orders, view)
    } else if (view === 'catalog') {
      const items = await api.books(role)
      if (version !== renderVersion) return
      el('content').replaceChildren()
      items.sort((a, b) => (featured.get(a.id) ?? 3) - (featured.get(b.id) ?? 3) || a.title.localeCompare(b.title, 'es'))
      catalog(items)
    } else {
      const [orders, books] = await Promise.all([api.orders(role === 'student' ? user.uid : undefined), api.books(role)])
      if (version !== renderVersion) return
      el('content').replaceChildren()
      circulation(orders, books, view)
    }
  } catch (error) {
    if (version !== renderVersion) return
    el('content').replaceChildren(node('p', errorText(error), 'empty'), button('Reintentar', () => void render()))
  }
}
function openView(view, focus = false) {
  currentView = view
  notice('status', '')
  for (const item of el('nav').children) {
    if (item.dataset.view === view) item.setAttribute('aria-current', 'page')
    else item.removeAttribute('aria-current')
  }
  void render()
  if (focus) el('page-title').focus()
}
function showWorkspace(data) {
  const newRole = data.role !== profile?.role
  profile = data
  el('login').hidden = true
  el('workspace').hidden = false
  if (!newRole) return
  const menu = views[data.role].map(([id, caption]) => {
    const item = button(caption, () => openView(id, true))
    item.dataset.view = id
    return item
  })
  el('nav').replaceChildren(...menu)
  openView(views[data.role][0][0], true)
}
function loginControls(disabled) {
  for (const button of el('access-form').querySelectorAll('button')) button.disabled = disabled
}
function watchSession(account) {
  unsubscribeProfile?.()
  user = account
  profile = null
  renderVersion++
  if (el('dialog').open) el('dialog').close()
  el('workspace').hidden = true
  el('login').hidden = false
  el('content').replaceChildren()
  if (!account) {
    loginControls(false)
    return
  }
  loginControls(true)
  unsubscribeProfile = onSnapshot(doc(db, 'profiles', account.uid), { includeMetadataChanges: true }, async snapshot => {
    if (user?.uid !== account.uid || snapshot.metadata.fromCache) return
    const data = snapshot.data()
    const expected = desiredRole
    desiredRole = null
    if (!data?.enabled || !Object.hasOwn(views, data.role) || (expected && expected !== data.role)) {
      await signOut(auth)
      notice('login-status', !data?.enabled
        ? 'El perfil está bloqueado o aún no tiene acceso a la biblioteca.'
        : 'Tu cuenta no tiene el perfil seleccionado.')
      return
    }
    el('access-form').reset()
    notice('login-status', '')
    showWorkspace(data)
  }, error => {
    if (user?.uid !== account.uid) return
    desiredRole = null
    void signOut(auth)
    notice('login-status', errorText(error))
  })
}
el('access-form').addEventListener('submit', async event => {
  event.preventDefault()
  const values = new FormData(event.currentTarget)
  desiredRole = event.submitter?.value ?? 'student'
  loginControls(true)
  notice('login-status', 'Validando credenciales…')
  try {
    await signInWithEmailAndPassword(auth, String(values.get('email')).trim(), String(values.get('password')))
  } catch (error) {
    desiredRole = null
    notice('login-status', errorText(error))
    loginControls(false)
  }
})
el('recover-password').addEventListener('click', () => {
  const address = el('access-form').elements.email
  if (!address.reportValidity()) return
  void sendPasswordResetEmail(auth, address.value.trim()).then(
    () => notice('login-status', 'Si la cuenta existe, Firebase emitirá el enlace de recuperación.'),
    error => notice('login-status', error.code === 'auth/user-not-found'
      ? 'Si la cuenta existe, Firebase emitirá el enlace de recuperación.' : errorText(error))
  )
})
el('signout').addEventListener('click', () => void signOut(auth))
el('dialog-cancel').addEventListener('click', () => el('dialog').close())
el('dialog').addEventListener('cancel', event => {
  if (el('dialog-ok').disabled) event.preventDefault()
})
el('dialog-form').addEventListener('submit', async event => {
  event.preventDefault()
  if (!dialogAction) {
    el('dialog').close()
    return
  }
  const action = dialogAction
  const currentUser = user?.uid
  el('dialog-ok').disabled = true
  el('dialog-cancel').disabled = true
  notice('dialog-error', '')
  try {
    const message = await action(Object.fromEntries(new FormData(event.currentTarget)))
    if (currentUser !== user?.uid) return
    const icon = node('img', undefined, 'success-icon')
    icon.src = './assets/success.png'
    icon.alt = ''
    showDialog(message, [icon], 'Aceptar', null)
    await render()
  } catch (error) {
    notice('dialog-error', errorText(error))
  } finally {
    el('dialog-ok').disabled = false
    el('dialog-cancel').disabled = false
  }
})
notice('login-status', local ? 'Demostración local · usa las cuentas ficticias del manual.' : 'Demostración académica · usa tu cuenta ficticia.')
onAuthStateChanged(auth, watchSession)
