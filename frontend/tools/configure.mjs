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
if (!registry || !escrow) throw new Error('В файле развёртывания отсутствуют адреса контрактов.')
const target = new URL('../.env.local', import.meta.url)
await writeFile(target, `VITE_RPC_URL=${rpcUrl}\nVITE_CHAIN_ID=${chainId}\nVITE_REGISTRY_ADDRESS=${registry}\nVITE_ESCROW_ADDRESS=${escrow}\n`)
console.log(`Настройки сохранены: ${fileURLToPath(target)}`)
