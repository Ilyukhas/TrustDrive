import { readFile, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'

const root = new URL('../../', import.meta.url)
const chainId = process.env.CHAIN_ID || '31337'
const rpcUrl = process.env.RPC_URL || 'http://127.0.0.1:8545'
const file = new URL(`broadcast/Deploy.s.sol/${chainId}/run-latest.json`, root)
const deployment = JSON.parse(await readFile(file, 'utf8'))
const address = name => deployment.transactions.find(tx => tx.transactionType === 'CREATE' && tx.contractName === name)?.contractAddress
const registry = address('CarRegistry')
const escrow = address('RentalEscrow')
const disputeResolver = address('DisputeResolver')
const vehicleCondition = address('VehicleCondition')
const disputeView = address('DisputeView')
const uploadUrl = process.env.UPLOAD_URL || 'http://127.0.0.1:8787'

if (!registry || !escrow || !disputeResolver || !vehicleCondition || !disputeView) {
  throw new Error('В broadcast нет всех пяти контрактов. Повторите развёртывание script/Deploy.s.sol.')
}
const target = new URL('../.env.local', import.meta.url)
await writeFile(
    target,
    [
        `VITE_RPC_URL=${rpcUrl}`,
        `VITE_CHAIN_ID=${chainId}`,
        `VITE_REGISTRY_ADDRESS=${registry}`,
        `VITE_ESCROW_ADDRESS=${escrow}`,
        `VITE_DISPUTE_RESOLVER_ADDRESS=${disputeResolver}`,
        `VITE_VEHICLE_CONDITION_ADDRESS=${vehicleCondition}`,
        `VITE_DISPUTE_VIEW_ADDRESS=${disputeView}`,
        `VITE_UPLOAD_URL=${uploadUrl}`,
        '',
    ].join('\n'),
)
console.log(`Настройки сохранены: ${fileURLToPath(target)}`)