import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { MAX_PHOTO_BYTES, PHOTO_TYPES } from '../src/photoRules.js'

const defaultDirectory = fileURLToPath(new URL('../uploads/', import.meta.url))
const localOrigin = /^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/
const fileName = /^\/uploads\/([a-f0-9]{64}\.(jpg|png|webp))$/

function detectType(body) {
  if (body.length > 3 && body[0] === 0xff && body[1] === 0xd8 && body[2] === 0xff) return 'image/jpeg'
  if (body.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png'
  if (body.toString('latin1', 0, 4) === 'RIFF' && body.toString('latin1', 8, 12) === 'WEBP') return 'image/webp'
  return ''
}

function reply(response, status, data) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' })
  response.end(JSON.stringify(data))
}

async function readBody(request) {
  const chunks = []
  let size = 0
  for await (const chunk of request) {
    size += chunk.length
    if (size <= MAX_PHOTO_BYTES) chunks.push(chunk)
  }
  return size > MAX_PHOTO_BYTES ? null : Buffer.concat(chunks)
}

export function createUploadServer(directory = defaultDirectory) {
  return createServer(async (request, response) => {
    try {
      const origin = request.headers.origin
      if (origin && localOrigin.test(origin)) {
        response.setHeader('Access-Control-Allow-Origin', origin)
        response.setHeader('Vary', 'Origin')
      }
      response.setHeader('X-Content-Type-Options', 'nosniff')

      if (request.method === 'OPTIONS') {
        response.writeHead(204, {
          'Access-Control-Allow-Methods': 'GET, POST',
          'Access-Control-Allow-Headers': 'Content-Type',
        })
        return response.end()
      }

      const match = request.method === 'GET' && fileName.exec(request.url)
      if (match) {
        const body = await readFile(join(directory, match[1])).catch(() => null)
        if (!body) return reply(response, 404, { error: 'Файл не найден.' })
        response.writeHead(200, {
          'Content-Type': detectType(body) || 'application/octet-stream',
          'Cache-Control': 'public, max-age=31536000, immutable',
        })
        return response.end(body)
      }

      if (request.method !== 'POST' || request.url !== '/uploads') return reply(response, 404, { error: 'Не найдено.' })
      if (origin && !localOrigin.test(origin)) return reply(response, 403, { error: 'Загрузка с этого адреса запрещена.' })
      const type = request.headers['content-type']
      if (!PHOTO_TYPES[type]) return reply(response, 415, { error: 'Поддерживаются только JPEG, PNG и WebP.' })
      const body = await readBody(request)
      if (!body) return reply(response, 413, { error: 'Фотография больше 5 МБ.' })
      if (detectType(body) !== type) return reply(response, 415, { error: 'Содержимое файла не соответствует формату.' })

      const name = `${createHash('sha256').update(body).digest('hex')}.${PHOTO_TYPES[type]}`
      await mkdir(directory, { recursive: true })
      await writeFile(join(directory, name), body)
      return reply(response, 201, { url: `http://${request.headers.host}/uploads/${name}` })
    } catch (error) {
      console.error(error)
      if (!response.headersSent) reply(response, 500, { error: 'Не удалось сохранить файл.' })
    }
  })
}

export function listenUploads(url = 'http://127.0.0.1:8787') {
  const { hostname, port } = new URL(url)
  const server = createUploadServer()
  server.on('error', error => {
    if (error.code === 'EADDRINUSE') console.warn(`Порт ${port} занят: считаем, что сервер фотографий уже запущен.`)
    else console.error(error)
  })
  server.listen(Number(port), hostname, () => console.log(`Сервер фотографий: ${url}`))
  return server
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  listenUploads(process.env.UPLOAD_URL)
}
