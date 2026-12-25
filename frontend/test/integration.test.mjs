import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { spawn } from 'node:child_process'
import test from 'node:test'
import { ContractFactory, JsonRpcProvider, parseEther } from 'ethers'
import { bookingValue, createClient, getWriter, loadSnapshot } from '../src/drive.js'

test('client performs rental lifecycle against real Foundry contracts in Anvil', { timeout: 60000 }, async t => {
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

  const missing = createClient({ ...config, registry: ownerAddress })
  t.after(() => missing.provider.destroy())
  await assert.rejects(loadSnapshot(missing, renterAddress))
})
