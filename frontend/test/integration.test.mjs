import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { spawn } from 'node:child_process'
import test from 'node:test'
import { ContractFactory, JsonRpcProvider, parseEther } from 'ethers'
import { bookingValue, createClient, getWriter, loadSnapshot } from '../src/drive.js'

test('client performs rental lifecycle against real Foundry contracts in Anvil', { timeout: 90000 }, async t => {
  const port = process.env.TEST_ANVIL_PORT || '18547'
  const rpcUrl = `http://127.0.0.1:${port}`
  const node = spawn(process.env.ANVIL_BIN || 'anvil', ['--port', port, '--silent'], { stdio: 'ignore' })
  let startupError
  node.on('error', error => { startupError = error })
  const provider = new JsonRpcProvider(rpcUrl, undefined, { cacheTimeout: -1 })
  t.after(() => { provider.destroy(); node.kill() })
  let connected = false
  for (let attempt = 0; attempt < 100; attempt++) {
    if (startupError) throw startupError
    try { await provider.send('eth_chainId', []); connected = true; break }
    catch { await new Promise(resolve => setTimeout(resolve, 100)) }
  }
  assert.equal(connected, true)
  const [owner, renter] = await Promise.all([
    provider.getSigner(0),
    provider.getSigner(1),
  ])
  const ownerAddress = await owner.getAddress()
  const renterAddress = await renter.getAddress()
  const artifact = async name => JSON.parse(await readFile(new URL(`../../out/${name}.sol/${name}.json`, import.meta.url), 'utf8'))
  const deploy = async (name, args = []) => {
    const data = await artifact(name)
    const contract = await new ContractFactory(data.abi, data.bytecode.object, owner).deploy(...args)
    await contract.waitForDeployment()
    return contract
  }
  const registry = await deploy('CarRegistry')
  const escrow = await deploy('RentalEscrow', [await registry.getAddress()])
  const arbiterAddress = await (await provider.getSigner(2)).getAddress()
  const resolver = await deploy('DisputeResolver', [await escrow.getAddress(), arbiterAddress])
  const backupAddress = await (await provider.getSigner(3)).getAddress()
  await (await resolver.setBackupArbiter(backupAddress)).wait()
  await (await escrow.setDisputeResolver(await resolver.getAddress())).wait()
  const config = {
    rpcUrl,
    chainId: '31337',
    registry: await registry.getAddress(),
    escrow: await escrow.getAddress(),
    disputeResolver: await resolver.getAddress(),
  }
  const client = createClient(config)
  t.after(() => client.provider.destroy())
  const wallet = address => ({
    request: ({ method, params = [] }) =>
        method === 'eth_accounts' || method === 'eth_requestAccounts'
            ? Promise.resolve([address])
            : provider.send(method, params),
  })
  const ownerWriter = await getWriter(client, wallet(ownerAddress), ownerAddress)
  const renterWriter = await getWriter(client, wallet(renterAddress), renterAddress)
  const send = async tx => (await tx).wait()

  assert.equal((await loadSnapshot(client, renterAddress)).cars.length, 0)
  await send(ownerWriter.registry.listCar('Toyota Camry', parseEther('0.01'), parseEther('0.1')))
  let snapshot = await loadSnapshot(client, renterAddress)
  assert.equal(snapshot.cars[0].model, 'Toyota Camry')
  assert.equal(snapshot.supportsDetails, true)
  assert.equal(snapshot.cars[0].year, 0)
  assert.equal(snapshot.cars[0].busy, false)

  // Отмена брони
  await send(renterWriter.escrow.bookCar(0, 2, { value: bookingValue(snapshot.cars[0], '2') }))
  snapshot = await loadSnapshot(client, renterAddress)
  assert.equal(snapshot.cars[0].busy, true)
  assert.equal(snapshot.rentals[0].status, 1)
  await send(renterWriter.escrow.cancelBooking(0))
  snapshot = await loadSnapshot(client, renterAddress)
  assert.equal(snapshot.cars[0].busy, false)
  assert.equal(snapshot.rentals[0].status, 5)

  // Полный цикл + таймаут
  await send(renterWriter.escrow.bookCar(0, 2, { value: bookingValue(snapshot.cars[0], '2') }))
  await send(ownerWriter.escrow.confirmHandover(1))
  snapshot = await loadSnapshot(client, renterAddress)
  assert.equal(snapshot.rentals[1].status, 7)
  assert.equal(snapshot.cars[0].busy, true)
  await assert.rejects(ownerWriter.escrow.confirmReceipt(1))
  await assert.rejects(renterWriter.escrow.requestReturn(1))
  await send(renterWriter.escrow.confirmReceipt(1))
  assert.equal((await loadSnapshot(client, renterAddress)).rentals[1].status, 2)
  await send(renterWriter.escrow.requestReturn(1))
  await provider.send('evm_increaseTime', [86400])
  await provider.send('evm_mine', [])
  await send(renterWriter.escrow.claimReturnTimeout(1))
  snapshot = await loadSnapshot(client, renterAddress)
  assert.equal(snapshot.rentals[1].status, 4)
  assert.equal(snapshot.cars[0].busy, false)

  await send(renterWriter.escrow.bookCar(0, 2, { value: bookingValue(snapshot.cars[0], '2') }))
  await send(ownerWriter.escrow.confirmHandover(2))
  await send(renterWriter.escrow.confirmReceipt(2))
  await send(renterWriter.escrow.openDispute(2))
  const arbiterView = await loadSnapshot(client, arbiterAddress)
  assert.equal(arbiterView.rentals.length, 0)
  assert.deepEqual(arbiterView.disputes.map(rental => rental.id), [2n])
  assert.deepEqual((await loadSnapshot(client, renterAddress)).disputes, [])
  const arbiterWriter = await getWriter(client, wallet(arbiterAddress), arbiterAddress)
  await send(arbiterWriter.disputeResolver.resolveDispute(2, 2500))
  assert.deepEqual((await loadSnapshot(client, arbiterAddress)).disputes, [])
  assert.equal((await loadSnapshot(client, renterAddress)).balance, parseEther('0.245'))
  assert.equal((await loadSnapshot(client, ownerAddress)).balance, parseEther('0.115'))

  // Снятие с публикации
  await assert.rejects(renterWriter.registry.deactivateCar(0))
  await send(ownerWriter.registry.deactivateCar(0))
  assert.equal((await loadSnapshot(client, renterAddress)).cars.length, 0)

  const details = {
    brand: 'Toyota', year: 2020, plate: 'TEST123', city: 'Иркутск',
    transmission: 'Автомат', fuel: 'Бензин', seats: 5,
    description: 'Передача у вокзала. Чистый салон.',
    photos: ['https://example.com/front.jpg', 'https://example.com/back.jpg'],
  }
  await send(ownerWriter.registry.listCarWithDetails('Camry', parseEther('0.01'), parseEther('0.1'), details))
  const extended = (await loadSnapshot(client, renterAddress)).cars[0]
  assert.equal(extended.brand, 'Toyota')
  assert.equal(extended.year, 2020)
  assert.equal(extended.plate, 'TEST123')
  assert.equal(extended.city, 'Иркутск')
  assert.equal(extended.transmission, 'Автомат')
  assert.equal(extended.fuel, 'Бензин')
  assert.equal(extended.seats, 5)
  assert.equal(extended.description, details.description)
  assert.deepEqual(extended.photos, details.photos)
  const rentalId = await client.escrow.nextRentalId()
  await send(renterWriter.escrow.bookCar(extended.id, 1, { value: bookingValue(extended, '1') }))
  assert.equal((await loadSnapshot(client, renterAddress)).cars[0].busy, true)
  await send(renterWriter.escrow.cancelBooking(rentalId))
  assert.equal((await loadSnapshot(client, renterAddress)).cars[0].busy, false)

  const refund = bookingValue(extended, '1')
  const beforeCancellation = await loadSnapshot(client, renterAddress)
  const ownerBalance = (await loadSnapshot(client, ownerAddress)).balance
  const rejectedId = await client.escrow.nextRentalId()
  await send(renterWriter.escrow.bookCar(extended.id, 1, { value: refund }))
  await assert.rejects(renterWriter.escrow.rejectBooking(rejectedId))
  await send(ownerWriter.escrow.rejectBooking(rejectedId))
  snapshot = await loadSnapshot(client, renterAddress)
  assert.equal(snapshot.rentals.find(item => item.id === rejectedId).status, 5)
  assert.equal(snapshot.balance, beforeCancellation.balance + refund)
  assert.equal(snapshot.cars[0].busy, false)

  const expiredId = await client.escrow.nextRentalId()
  await send(renterWriter.escrow.bookCar(extended.id, 1, { value: refund }))
  await send(ownerWriter.escrow.confirmHandover(expiredId))
  snapshot = await loadSnapshot(client, renterAddress)
  const waiting = snapshot.rentals.find(item => item.id === expiredId)
  assert.equal(waiting.handoverDeadline - waiting.bookedAt, 86400n)
  assert.equal(waiting.status, 7)
  await assert.rejects(renterWriter.escrow.claimHandoverTimeout(expiredId))
  await provider.send('evm_setNextBlockTimestamp', [Number(waiting.handoverDeadline)])
  await provider.send('evm_mine', [])
  snapshot = await loadSnapshot(client, renterAddress)
  assert.ok(snapshot.chainTimestamp >= waiting.handoverDeadline)
  await assert.rejects(renterWriter.escrow.confirmReceipt(expiredId))
  await assert.rejects(ownerWriter.escrow.claimHandoverTimeout(expiredId))
  await send(renterWriter.escrow.claimHandoverTimeout(expiredId))
  snapshot = await loadSnapshot(client, renterAddress)
  assert.equal(snapshot.rentals.find(item => item.id === expiredId).status, 5)
  assert.equal(snapshot.balance, beforeCancellation.balance + 2n * refund)
  assert.equal(snapshot.cars[0].busy, false)
  await assert.rejects(renterWriter.escrow.claimHandoverTimeout(expiredId))

  const noHandoverId = await client.escrow.nextRentalId()
  await send(renterWriter.escrow.bookCar(extended.id, 1, { value: refund }))
  const noHandoverDeadline = await client.escrow.handoverDeadline(noHandoverId)
  await provider.send('evm_setNextBlockTimestamp', [Number(noHandoverDeadline)])
  await provider.send('evm_mine', [])
  await assert.rejects(ownerWriter.escrow.confirmHandover(noHandoverId))
  await send(renterWriter.escrow.claimHandoverTimeout(noHandoverId))
  snapshot = await loadSnapshot(client, renterAddress)
  assert.equal(snapshot.balance, beforeCancellation.balance + 3n * refund)
  assert.equal(snapshot.cars[0].busy, false)
  assert.equal((await loadSnapshot(client, ownerAddress)).balance, ownerBalance)
  await send(renterWriter.escrow.withdraw())
  assert.equal((await loadSnapshot(client, renterAddress)).balance, 0n)

  const detailedId = await client.escrow.nextRentalId()
  await send(renterWriter.escrow.bookCar(extended.id, 1, { value: refund }))
  await send(ownerWriter.escrow.confirmHandover(detailedId))
  await send(renterWriter.escrow.confirmReceipt(detailedId))
  await send(renterWriter.escrow.openDisputeWithDetails(detailedId, {
    description: 'Повреждение при передаче', evidenceURI: 'ipfs://claim',
    requestedRefund: parseEther('0.005'), requestedCompensation: 0,
  }))
  await send(ownerWriter.disputeResolver.submitResponse(detailedId, 'Прошу учесть фотографии', 'ipfs://response'))
  const backupWriter = await getWriter(client, wallet(backupAddress), backupAddress)
  let backupView = await loadSnapshot(client, backupAddress)
  assert.equal(backupView.isBackupArbiter, true)
  const detailed = backupView.disputes.find(item => item.id === detailedId)
  assert.equal(detailed.dispute.response, 'Прошу учесть фотографии')
  assert.equal(detailed.dispute.responseEvidenceURI, 'ipfs://response')
  await assert.rejects(backupWriter.disputeResolver.resolveDisputeWithAmounts(detailedId, 0, 0, 'Решение'))
  await provider.send('evm_setNextBlockTimestamp', [Number(detailed.dispute.responseDeadline + backupView.reviewPeriod)])
  await provider.send('evm_mine', [])
  await send(backupWriter.disputeResolver.resolveDisputeWithAmounts(detailedId, parseEther('0.005'), 0, 'Решение резервного арбитра'))
  backupView = await loadSnapshot(client, backupAddress)
  assert.equal(backupView.disputes.length, 0)
  snapshot = await loadSnapshot(client, renterAddress)
  const decided = snapshot.rentals.find(item => item.id === detailedId)
  assert.equal(decided.status, 4)
  assert.equal(decided.dispute.resolved, true)
  assert.equal(decided.dispute.decision, 'Решение резервного арбитра')
  assert.equal(decided.dispute.paymentRefund, parseEther('0.005'))

  const timelyId = await client.escrow.nextRentalId()
  await send(renterWriter.escrow.bookCar(extended.id, 1, { value: refund }))
  await send(ownerWriter.escrow.confirmHandover(timelyId))
  await send(renterWriter.escrow.confirmReceipt(timelyId))
  const expected = await client.escrow.expectedReturnAt(timelyId)
  await provider.send('evm_setNextBlockTimestamp', [Number(expected) - 10])
  await provider.send('evm_mine', [])
  await send(renterWriter.escrow.requestReturn(timelyId))
  await provider.send('evm_setNextBlockTimestamp', [Number(expected) + 4 * 86400])
  await provider.send('evm_mine', [])
  await assert.rejects(ownerWriter.escrow.forceOverdueReturn(timelyId))
  const beforeTimelyReturn = (await loadSnapshot(client, renterAddress)).balance
  await send(renterWriter.escrow.claimReturnTimeout(timelyId))
  assert.equal((await loadSnapshot(client, renterAddress)).balance, beforeTimelyReturn + extended.deposit)

  const missing = createClient({ ...config, registry: ownerAddress })
  t.after(() => missing.provider.destroy())
  await assert.rejects(loadSnapshot(missing, renterAddress))
})
