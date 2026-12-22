import assert from 'node:assert/strict'
import test from 'node:test'
import { bookingValue, createClient, errorMessage, getWriter, sameAddress, timeoutDeadline } from '../src/drive.js'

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
  assert.throws(() => createClient({ registry: '', escrow: '' }), /npm run configure/)
  assert.equal(errorMessage({ code: 4001 }), 'Транзакция отменена в кошельке.')
})

test('wrong network and changed account are rejected before signing', async () => {
  const client = { config: { chainId: '31337' } }
  await assert.rejects(getWriter(client, { request: async () => '0x1' }, '0xabc'), /сеть/)
  const ethereum = { request: async ({ method }) => method === 'eth_chainId' ? '0x7a69' : ['0xdef'] }
  await assert.rejects(getWriter(client, ethereum, '0xabc'), /Аккаунт изменился/)
  await assert.rejects(getWriter(client, null, ''), /MetaMask/)
})