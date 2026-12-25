import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { parseEther } from 'ethers'
import { createUploadServer } from '../server/uploads.mjs'
import { emptyFilters, filterCars } from '../src/catalog.js'
import { parseCondition } from '../src/conditionForm.js'
import { loadDisputeIds } from '../src/drive.js'
import { rentalActions } from '../src/rentalRules.js'

const cars = [
  { id: 0n, brand: 'Toyota', model: 'Camry', city: 'Иркутск', year: 2020, price: parseEther('0.02'), deposit: parseEther('0.1'), transmission: 'Автомат', fuel: 'Бензин', seats: 5, busy: false },
  { id: 1n, brand: 'Lada', model: 'Vesta', city: 'Ангарск', year: 2022, price: parseEther('0.01'), deposit: parseEther('0.2'), transmission: 'Механика', fuel: 'Бензин', seats: 5, busy: true },
]
const ids = changes => filterCars(cars, { ...emptyFilters, ...changes }).map(car => car.id)

test('Поиск, фильтры и сортировка работают совместно', () => {
  assert.deepEqual(ids({}), [0n, 1n])
  assert.deepEqual(ids({ query: 'toyota cam' }), [0n])
  assert.deepEqual(ids({ fuel: 'Бензин', freeOnly: true }), [0n])
  assert.deepEqual(ids({ yearFrom: '2021', priceTo: '0,01' }), [1n])
  assert.deepEqual(ids({ depositFrom: '0.15', city: 'Иркутск' }), [])
  assert.deepEqual(ids({ sort: 'price-asc' }), [1n, 0n])
  assert.deepEqual(ids({ sort: 'year-desc' }), [1n, 0n])
})

test('С модулем актов таймаут и подтверждение требуют согласованного акта', () => {
  const rental = { owner: '0x1', renter: '0x2', status: 3, returnRequestedAt: 100n, expectedReturnAt: 200n, requiresCondition: true }
  const late = 100n + 86400n
  assert.equal(rentalActions(rental, '0x2', late).canClaimTimeout, false)
  assert.equal(rentalActions(rental, '0x1', late).canOpenDispute, true)
  const agreed = { ...rental, returnReport: { ownerConfirmed: true, renterConfirmed: true } }
  assert.equal(rentalActions(agreed, '0x2', late).canClaimTimeout, true)
  assert.equal(rentalActions(agreed, '0x1', late).canOpenDispute, false)
  assert.equal(rentalActions({ ...rental, status: 4 }, '0x1', late).awaitingCarReturn, true)
})

test('Акт проверяет пробег и топливо', () => {
  const fields = values => new Map(Object.entries({ mileage: '100', fuel: '50', damages: '', ...values }))
  assert.equal(parseCondition(fields({})).mileage, 100n)
  assert.throws(() => parseCondition(fields({}), 101n), /Пробег/)
  assert.throws(() => parseCondition(fields({ fuel: '101' })), /топлива/)
})

test('Пустая страница очереди не останавливает обход', async () => {
  const pages = { 0: [[], 200n], 200: [[7n], 250n] }
  const resolver = { disputeCount: async () => 250n, getDisputePage: async (queue, cursor) => pages[Number(cursor)] }
  assert.deepEqual(await loadDisputeIds(resolver, 4), [7n])
})

test('Сервер сохраняет фотографию и отклоняет посторонние файлы', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'uploads-'))
  let server = createUploadServer(directory)
  const listen = () => new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${server.address().port}`)))
  let base = await listen()
  t.after(async () => { server.close(); await rm(directory, { recursive: true }) })
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1])
  const post = (body, type, headers = {}) => fetch(`${base}/uploads`, { method: 'POST', body, headers: { 'Content-Type': type, ...headers } })

  const saved = await post(png, 'image/png')
  assert.equal(saved.status, 201)
  const path = new URL((await saved.json()).url).pathname
  assert.equal((await post('text', 'image/png')).status, 415)
  assert.equal((await post('<svg/>', 'image/svg+xml')).status, 415)
  assert.equal((await post(Buffer.alloc(5 * 1024 * 1024 + 1), 'image/png')).status, 413)
  assert.equal((await post(png, 'image/png', { Origin: 'https://evil.example' })).status, 403)
  assert.equal((await fetch(`${base}/uploads/..%2Fpackage.json`)).status, 404)

  server.close()
  server = createUploadServer(directory)
  base = await listen()
  const again = await fetch(base + path)
  assert.equal(again.headers.get('content-type'), 'image/png')
  assert.deepEqual(Buffer.from(await again.arrayBuffer()), png)
})
