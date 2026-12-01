import { createServer } from 'node:http'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { extname } from 'node:path'

const publicRoot = new URL('../public/', import.meta.url)
const html = await readFile(new URL('index.html', publicRoot), 'utf8')
const importMap = html.match(/<script type="importmap">([\s\S]*?)<\/script>/)[1].replace(/\r\n/g, '\n')
const importMapHash = createHash('sha256').update(importMap).digest('base64')
const mime = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.png': 'image/png', '.txt': 'text/plain; charset=utf-8',
  '.woff2': 'font/woff2'
}
const port = Number(process.env.BIBLIOTECA_PORT || 4173)
createServer(async (request, response) => {
  try {
    if (!['GET', 'HEAD'].includes(request.method)) {
      response.writeHead(405, { Allow: 'GET, HEAD' }).end()
      return
    }
    const pathname = new URL(request.url, 'http://127.0.0.1').pathname
    const key = decodeURIComponent(pathname).replace(/^\//, '') || 'index.html'
    if (!/^(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_-]+\.[A-Za-z0-9]+$/.test(key) || !mime[extname(key)]) {
      response.writeHead(404).end()
      return
    }
    const bytes = await readFile(new URL(key, publicRoot))
    response.writeHead(200, {
      'Content-Type': mime[extname(key)],
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'Cache-Control': 'no-store',
      'Content-Security-Policy': "default-src 'self'; script-src 'self' 'sha256-" + importMapHash + "'; style-src 'self'; img-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'; connect-src 'self' http://127.0.0.1:9099 http://127.0.0.1:8080 https://identitytoolkit.googleapis.com https://securetoken.googleapis.com https://firestore.googleapis.com"
    }).end(request.method === 'HEAD' ? undefined : bytes)
  } catch (error) {
    response.writeHead(error.code === 'ENOENT' ? 404 : 400).end()
  }
}).listen(port, '127.0.0.1', () => process.stdout.write('Biblioteca Digital en http://127.0.0.1:' + port + '\n'))
