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
  assert.equal(connected, true, 'Anvil did not start')
  const [owner, renter] = await Promise.all([provider.getSigner(0), provider.getSigner(1)])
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
  const config = { rpcUrl, chainId: '31337', registry: await registry.getAddress(), escrow: await escrow.getAddress() }
  const client = createClient(config)
  t.after(() => client.provider.destroy())
  const wallet = address => ({ request: ({ method, params = [] }) => method === 'eth_accounts' || method === 'eth_requestAccounts' ? Promise.resolve([address]) : provider.send(method, params) })
  const ownerWriter = await getWriter(client, wallet(ownerAddress), ownerAddress)
  const renterWriter = await getWriter(client, wallet(renterAddress), renterAddress)
  const send = async tx => (await tx).wait()

  assert.equal((await loadSnapshot(client, renterAddress)).cars.length, 0)
  await send(ownerWriter.registry.listCar('Toyota Camry', parseEther('0.01'), parseEther('0.1')))
  let snapshot = await loadSnapshot(client, renterAddress)
  assert.equal(snapshot.cars[0].model, 'Toyota Camry')
  assert.equal(snapshot.cars[0].busy, false)
  await send(renterWriter.escrow.bookCar(0, 2, { value: bookingValue(snapshot.cars[0], '2') }))
  snapshot = await loadSnapshot(client, renterAddress)
  assert.equal(snapshot.cars[0].busy, true)
  assert.equal(snapshot.rentals[0].status, 1)
  assert.equal((await loadSnapshot(client, await (await provider.getSigner(2)).getAddress())).rentals.length, 0)
  await assert.rejects(renterWriter.escrow.confirmHandover(0))
  await send(ownerWriter.escrow.confirmHandover(0))
  assert.equal((await loadSnapshot(client, renterAddress)).rentals[0].status, 2)
  await send(renterWriter.escrow.requestReturn(0))
  assert.equal((await loadSnapshot(client, ownerAddress)).rentals[0].status, 3)
  await send(ownerWriter.escrow.confirmReturn(0))
  snapshot = await loadSnapshot(client, renterAddress)
  assert.equal(snapshot.rentals[0].status, 4)
  assert.equal(snapshot.balance, parseEther('0.1'))
  assert.equal(snapshot.cars[0].busy, false)
  assert.equal((await loadSnapshot(client, ownerAddress)).balance, parseEther('0.02'))
  await send(ownerWriter.escrow.withdraw())
  await send(renterWriter.escrow.withdraw())
  assert.equal((await loadSnapshot(client, renterAddress)).balance, 0n)
  assert.equal(await provider.getBalance(config.escrow), 0n)

  const missing = createClient({ ...config, registry: ownerAddress })
  t.after(() => missing.provider.destroy())
  await assert.rejects(loadSnapshot(missing, renterAddress), /Контракты не найдены/)
})
