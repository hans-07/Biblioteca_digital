import { randomBytes } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { DAY_MS } from '../public/model.js'

const auth = 'http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:'
const firestore = 'http://127.0.0.1:8080/v1/projects/demo-biblioteca-inacap/databases/(default)/documents/'
const credentialsFile = new URL('../demo-local.accounts.json', import.meta.url)
const accounts = [
  ['estudiante', 'student', 'Estudiante Demo'],
  ['bibliotecario', 'librarian', 'Bibliotecario Demo'],
  ['administrador', 'admin', 'Administrador Demo'],
  ['estudiante2', 'student', 'Estudiante 2 Demo'],
  ['bloqueado', 'student', 'Estudiante Bloqueado']
]
const books = [
  ['9788447308229', 'Santuario', 'William Faulkner', 2, 2],
  ['9780451524935', '1984', 'George Orwell', 1, 1],
  ['9788420674204', 'La metamorfosis', 'Franz Kafka', 1, 0]
]

async function localPasswords() {
  let passwords
  try {
    passwords = JSON.parse(await readFile(credentialsFile, 'utf8'))
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
    passwords = Object.fromEntries(accounts.map(([alias]) => [alias, randomBytes(12).toString('base64url') + '!7']))
    try {
      await writeFile(credentialsFile, JSON.stringify(passwords, null, 2) + '\n', { flag: 'wx', mode: 0o600 })
    } catch (writeError) {
      if (writeError.code !== 'EEXIST') throw writeError
      return localPasswords()
    }
  }
  const values = accounts.map(([alias]) => passwords?.[alias])
  if (values.some(password => typeof password !== 'string' || password.length < 6)
    || new Set(values).size !== accounts.length) {
    throw new Error('Deja una contraseña distinta de al menos seis caracteres para cada usuario en demo-local.accounts.json.')
  }
  return passwords
}

async function account(alias, password) {
  const email = alias + '@biblioteca.example'
  const settings = { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password, returnSecureToken: true }) }
  let response = await fetch(auth + 'signUp?key=demo-local-api-key', settings)
  let body = await response.json()
  if (body.error?.message === 'EMAIL_EXISTS') {
    response = await fetch(auth + 'signInWithPassword?key=demo-local-api-key', settings)
    body = await response.json()
  }
  if (!response.ok) throw new Error('El emulador de Auth rechazó la cuenta ' + alias + ' · ' + body.error?.message)
  return body.localId
}

function field(value) {
  if (value == null) return { nullValue: null }
  if (typeof value === 'boolean') return { booleanValue: value }
  if (typeof value === 'number') return { integerValue: String(value) }
  if (value instanceof Date) return { timestampValue: value.toISOString() }
  return { stringValue: value }
}

async function insert(path, record) {
  const fields = Object.fromEntries(Object.entries(record).map(([key, value]) => [key, field(value)]))
  const response = await fetch(firestore + path + '?currentDocument.exists=false', {
    method: 'PATCH', headers: { Authorization: 'Bearer owner', 'Content-Type': 'application/json' },
    body: JSON.stringify({ fields })
  })
  if (response.ok) return
  const body = await response.json()
  if (body.error?.status === 'ALREADY_EXISTS' || body.error?.status === 'FAILED_PRECONDITION') return
  throw new Error('Error al sembrar ' + path + ' · ' + body.error?.message)
}

try {
  // The password file is local, excluded from Git and outside the served directory.
  const passwords = await localPasswords()
  const users = {}
  for (const [alias, role, name] of accounts) {
    users[alias] = await account(alias, passwords[alias])
    await insert('profiles/' + users[alias], { role, name, enabled: alias !== 'bloqueado' })
  }
  for (const [id, title, author, total, available] of books) {
    await insert('books/' + id, { title, author, total, available, archived: false, lastOrder: '', movedAt: null })
  }
  const isbn = books[2][0]
  const uid = users.estudiante2
  const approvedAt = new Date(Date.now() - 16.5 * DAY_MS)
  await insert('orders/' + uid + '~' + isbn, {
    uid, isbn, state: 'active', requestedAt: approvedAt, changedAt: approvedAt,
    approvedAt, returnedAt: null, paidAt: null, daysLate: 0, fine: 0, handledBy: users.bibliotecario
  })
  process.stdout.write('Datos ficticios listos.\n')
  process.stdout.write('Contraseñas locales: demo-local.accounts.json.\n')
} catch (error) {
  process.stderr.write('No se pudo cargar la demo. Inicia primero los dos emuladores. ' + error.message + '\n')
  process.exitCode = 1
}
