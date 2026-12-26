import assert from 'node:assert/strict'
import test from 'node:test'
import { bookingValue, createClient, errorMessage, getWriter, sameAddress, timeoutDeadline } from '../src/drive.js'
import { parseCarDetails, photoUrl } from '../src/carDetails.js'
import { rentalActions, canDecideDispute } from '../src/rentalRules.js'
import { parseClaim, parseResponse, parseDecision } from '../src/disputeForm.js'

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

test('После изменения статуса кошелёк заново проверяет разрешение операции', async () => {
  const address = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8'
  const target = '0xe7f1725E7734CE288F8367e1Bb143E90bb3F0512'
  let active = false
  let estimates = 0
  const ethereum = {
    async request({ method }) {
      if (method === 'eth_chainId') return '0x7a69'
      if (method === 'eth_accounts') return [address]
      if (method === 'eth_estimateGas') {
        estimates++
        if (!active) throw { code: -32000, message: 'execution reverted' }
        return '0x5208'
      }
      throw new Error(method)
    },
  }
  const contract = { connect: signer => signer }
  const writer = await getWriter({ config: { chainId: '31337' }, registry: contract, escrow: contract }, ethereum, address)
  try {
    const tx = { to: target, data: '0x586765820000000000000000000000000000000000000000000000000000000000000001' }
    await assert.rejects(writer.escrow.estimateGas(tx))
    active = true
    assert.equal(await writer.escrow.estimateGas(tx), 21000n)
    assert.equal(estimates, 2)
  } finally {
    writer.escrow.provider.destroy()
  }
})

test('Технические подробности не попадают в сообщение пользователю', () => {
  assert.equal(
    errorMessage({ reason: 'execution reverted', shortMessage: 'RPC failed', message: 'http://127.0.0.1:8545' }),
    'Не удалось выполнить операцию. Обновите страницу и попробуйте снова.',
  )
  assert.equal(errorMessage({ code: 'INSUFFICIENT_FUNDS' }), 'Недостаточно средств для оплаты и комиссии.')
})

const owner = '0x111'
const renter = '0x222'
const arbiter = '0x333'
const rental = {
  owner, renter, status: 1, handoverDeadline: 1000n, expectedReturnAt: 2000n,
  returnRequestedAt: 0n, payment: 20n, deposit: 100n, dispute: null,
}

test('После срока передачи остаётся возврат денег вместо подтверждений', () => {
  assert.equal(rentalActions(rental, owner, 999n).canConfirmHandover, true)
  assert.equal(rentalActions(rental, owner, 1000n).canConfirmHandover, false)
  assert.equal(rentalActions(rental, renter, 1000n).canClaimHandover, true)
  const waiting = { ...rental, status: 7 }
  assert.equal(rentalActions(waiting, renter, 999n).canConfirmReceipt, true)
  assert.equal(rentalActions(waiting, renter, 1000n).canConfirmReceipt, false)
  assert.equal(rentalActions(waiting, renter, 1000n).canClaimHandover, true)
  assert.equal(rentalActions(waiting, arbiter, 1000n).canClaimHandover, false)
  assert.equal(rentalActions(waiting, owner, 1000n).canClaimHandover, true)
})

test('Срок возврата отсчитывается от позднего согласования акта', () => {
  const returnReport = { ownerConfirmed: true, renterConfirmed: true, confirmedAt: 200000n }
  const late = { ...rental, status: 3, returnRequestedAt: 1900n, requiresCondition: true, returnReport }
  assert.equal(rentalActions(late, renter, 200001n).canClaimTimeout, false)
  assert.equal(rentalActions(late, owner, 200001n).canConfirmReturn, true)
  assert.equal(rentalActions(late, owner, 200001n).canOpenDispute, true)
  assert.equal(rentalActions(late, renter, 286400n).canClaimTimeout, true)
})

test('На границе возврата владелец теряет подтверждение и спор, арендатор получает таймаут', () => {
  const returning = { ...rental, status: 3, returnRequestedAt: 1900n }
  const deadline = 1900n + 86400n
  assert.equal(rentalActions(returning, owner, deadline - 1n).canConfirmReturn, true)
  assert.equal(rentalActions(returning, owner, deadline).canConfirmReturn, false)
  assert.equal(rentalActions(returning, owner, deadline).canOpenDispute, false)
  assert.equal(rentalActions(returning, renter, deadline).canClaimTimeout, true)
  assert.equal(rentalActions(returning, owner, deadline).canClaimTimeout, false)
  assert.equal(rentalActions(returning, owner, deadline + 999999n).canForceOverdue, false)
  assert.equal(rentalActions(returning, renter, deadline + 999999n).overdue, false)
})

test('Принудительное завершение доступно владельцу только для активной просрочки', () => {
  const active = { ...rental, status: 2 }
  const deadline = 2000n + 72n * 3600n
  assert.equal(rentalActions(active, owner, deadline - 1n).canForceOverdue, false)
  assert.equal(rentalActions(active, owner, deadline).canForceOverdue, true)
  assert.equal(rentalActions(active, renter, deadline).canForceOverdue, false)
  for (const status of [0, 1, 3, 4, 5, 6, 7]) {
    assert.equal(rentalActions({ ...rental, status }, owner, deadline).canForceOverdue, false)
  }
})

test('Резервный арбитр ждёт срок и не может решать собственный спор', () => {
  const item = { ...rental, dispute: { openedBy: renter, responseDeadline: 1000n, responded: false, resolved: false } }
  const backup = { isArbiter: false, isBackupArbiter: true, reviewPeriod: 172800n }
  assert.equal(canDecideDispute(item, arbiter, backup, 173799n), false)
  assert.equal(canDecideDispute(item, arbiter, backup, 173800n), true)
  assert.equal(canDecideDispute(item, renter, backup, 173800n), false)
  assert.equal(canDecideDispute(item, owner, backup, 173800n), false)
  assert.equal(canDecideDispute(item, arbiter, { ...backup, isArbiter: true }, 999n), false)
  item.dispute.responded = true
  assert.equal(canDecideDispute(item, arbiter, { ...backup, isArbiter: true }, 999n), true)
  assert.equal(canDecideDispute(item, arbiter, backup, 999n), false)
  item.dispute.resolved = true
  assert.equal(canDecideDispute(item, arbiter, backup, 173800n), false)
})

test('Суммы проверяются до кошелька, ошибки остаются понятными пользователю', () => {
  const fields = new Map(Object.entries({ description: 'Причина', evidenceURI: '', requestedRefund: '0,01', requestedCompensation: '' }))
  const funds = { payment: 10000000000000000n, deposit: 100000000000000000n }
  assert.equal(parseClaim(fields, funds).requestedRefund, funds.payment)
  for (const value of ['-0.01', '0.02', 'abc', '1e-3']) {
    fields.set('requestedRefund', value)
    assert.throws(() => parseClaim(fields, funds), /сумм|Возврат/i)
  }
  fields.set('requestedRefund', '')
  fields.set('evidenceURI', 'a'.repeat(1001))
  assert.throws(() => parseClaim(fields, funds), /Ссылка/)
  fields.set('evidenceURI', '')
  fields.set('description', 'я'.repeat(2001))
  assert.throws(() => parseClaim(fields, funds), /длинный/)
  assert.throws(() => parseResponse(new Map([['response', '']])) , /Напишите/)
  assert.throws(() => parseDecision(new Map([['decision', '']]), funds), /обоснование/)
  const decision = new Map([['decision', 'Рассмотрено'], ['paymentRefund', '0.01'], ['ownerCompensation', '0.1']])
  assert.equal(parseDecision(decision, funds).ownerCompensation, funds.deposit)
  decision.set('ownerCompensation', '0.11')
  assert.throws(() => parseDecision(decision, funds), /Компенсация/)
})
