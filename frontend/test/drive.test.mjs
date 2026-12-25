import assert from 'node:assert/strict'
import test from 'node:test'
import { bookingValue, createClient, errorMessage, getWriter, sameAddress, timeoutDeadline } from '../src/drive.js'
import { parseCarDetails, photoUrl } from '../src/carDetails.js'

test('Характеристики и фотографии проверяются до отправки', () => {
  const fields = new Map(Object.entries({
    brand: ' Toyota ', year: '2020', plate: ' test123 ', city: 'Иркутск',
    transmission: 'Автомат', fuel: 'Бензин', seats: '5', description: 'Описание',
    photos: 'https://example.com/front.jpg\nhttps://example.com/back.jpg',
  }))
  const details = parseCarDetails(fields)
  assert.equal(details.brand, 'Toyota')
  assert.equal(details.plate, 'TEST123')
  assert.equal(details.photos.length, 2)
  assert.equal(photoUrl('javascript:alert(1)'), '')
  assert.equal(photoUrl('file:///C:/photo.jpg'), '')
  fields.set('year', '1800')
  assert.throws(() => parseCarDetails(fields))
  fields.set('year', '2020')
  fields.set('photos', 'javascript:alert(1)')
  assert.throws(() => parseCarDetails(fields))
  fields.set('photos', '')
  assert.deepEqual(parseCarDetails(fields).photos, [])
})

test('payment uses integer wei and rejects invalid duration', () => {
  const car = { price: 10000000000000001n, deposit: 20000000000000003n }
  assert.equal(bookingValue(car, '3'), 50000000000000006n)
  for (const value of ['', '0', '-1', '1.5', 'abc']) assert.throws(() => bookingValue(car, value))
})

test('account comparison ignores case and excludes missing accounts', () => {
  assert.equal(sameAddress('0xAbC', '0xabc'), true)
  assert.equal(sameAddress('', ''), false)
})

test('timeout deadline adds 24 hours', () => {
  assert.equal(timeoutDeadline(0n), 86400n)
  assert.equal(timeoutDeadline(1000n), 87400n)
})

test('missing deployment has an actionable error', () => {
  assert.throws(() => createClient({ registry: '', escrow: '' }))
  assert.equal(errorMessage({ code: 4001 }), 'Транзакция отменена в кошельке.')
})

test('wrong network and changed account are rejected before signing', async () => {
  const client = { config: { chainId: '31337' } }
  await assert.rejects(getWriter(client, { request: async () => '0x1' }, '0xabc'), /сеть/)
  const ethereum = { request: async ({ method }) => method === 'eth_chainId' ? '0x7a69' : ['0xdef'] }
  await assert.rejects(getWriter(client, ethereum, '0xabc'), /Аккаунт изменился/)
  await assert.rejects(getWriter(client, null, ''), /MetaMask/)
})

test('Технические подробности не попадают в сообщение пользователю', () => {
  assert.equal(
    errorMessage({ reason: 'execution reverted', shortMessage: 'RPC failed', message: 'http://127.0.0.1:8545' }),
    'Не удалось выполнить операцию. Обновите страницу и попробуйте снова.',
  )
  assert.equal(errorMessage({ code: 'INSUFFICIENT_FUNDS' }), 'Недостаточно средств для оплаты и комиссии.')
})
