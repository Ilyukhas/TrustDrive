import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { formatEther, parseEther } from 'ethers'
import { bookingValue, createClient, errorMessage, getWriter, loadSnapshot, sameAddress } from './drive'
import './App.css'

const config = {
  rpcUrl: import.meta.env.VITE_RPC_URL || 'http://127.0.0.1:8545',
  chainId: import.meta.env.VITE_CHAIN_ID || '31337',
  registry: import.meta.env.VITE_REGISTRY_ADDRESS || '',
  escrow: import.meta.env.VITE_ESCROW_ADDRESS || '',
}
const statuses = ['Нет', 'Забронировано', 'Выдано', 'Ожидает возврата', 'Завершено']
const short = address => `${address.slice(0, 6)}…${address.slice(-4)}`

function App() {
  const setup = useMemo(() => {
    try { return { client: createClient(config), error: '' } }
    catch (error) { return { client: null, error: errorMessage(error) } }
  }, [])
  const [account, setAccount] = useState('')
  const [chainId, setChainId] = useState('')
  const [snapshot, setSnapshot] = useState({ cars: [], rentals: [], balance: 0n })
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [pending, setPending] = useState(false)
  const [loading, setLoading] = useState(false)
  const [ready, setReady] = useState(false)
  const [revision, setRevision] = useState(0)
  const [days, setDays] = useState({})
  const sequence = useRef(0)
  const transactionLock = useRef(false)
  const correctNetwork = chainId && BigInt(chainId) === BigInt(config.chainId)
  const canWrite = Boolean(account && correctNetwork && ready && !pending && !loading)

  const refresh = useCallback(async () => {
    if (!setup.client) return
    const request = ++sequence.current
    setLoading(true)
    try {
      const next = await loadSnapshot(setup.client, account)
      if (request === sequence.current) {
        setSnapshot(next)
        setReady(true)
        setError('')
      }
    } catch (failure) {
      if (request === sequence.current) {
        setReady(false)
        setError(errorMessage(failure))
      }
    } finally {
      if (request === sequence.current) setLoading(false)
    }
  }, [setup, account])

  useEffect(() => {
    let active = true
    const timer = setTimeout(() => { if (active) void refresh() }, 0)
    const counter = sequence
    return () => { active = false; clearTimeout(timer); counter.current++ }
  }, [refresh, revision])

  useEffect(() => {
    const ethereum = window.ethereum
    if (!ethereum) return
    let active = true
    const accountsChanged = accounts => { if (active) setAccount(accounts[0] || '') }
    const chainChanged = value => { if (active) setChainId(value) }
    const disconnected = () => { if (active) { setAccount(''); setChainId('') } }
    ethereum.on?.('accountsChanged', accountsChanged)
    ethereum.on?.('chainChanged', chainChanged)
    ethereum.on?.('disconnect', disconnected)
    Promise.all([
      ethereum.request({ method: 'eth_accounts' }),
      ethereum.request({ method: 'eth_chainId' }),
    ]).then(([accounts, chain]) => { accountsChanged(accounts); chainChanged(chain) })
      .catch(failure => { if (active) setError(errorMessage(failure)) })
    return () => {
      active = false
      ethereum.removeListener?.('accountsChanged', accountsChanged)
      ethereum.removeListener?.('chainChanged', chainChanged)
      ethereum.removeListener?.('disconnect', disconnected)
    }
  }, [])

  async function connectWallet() {
    if (!window.ethereum) { setError('Установите расширение MetaMask и обновите страницу.'); return }
    try {
      const accounts = await window.ethereum.request({ method: 'eth_requestAccounts' })
      setAccount(accounts[0] || '')
      setChainId(await window.ethereum.request({ method: 'eth_chainId' }))
      setError('')
    } catch (failure) { setError(errorMessage(failure)) }
  }

  async function switchNetwork() {
    const chain = `0x${BigInt(config.chainId).toString(16)}`
    try {
      try { await window.ethereum.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: chain }] }) }
      catch (failure) {
        if (failure.code !== 4902) throw failure
        await window.ethereum.request({ method: 'wallet_addEthereumChain', params: [{
          chainId: chain, chainName: 'TrustDrive Local', rpcUrls: [config.rpcUrl],
          nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
        }] })
      }
      setChainId(await window.ethereum.request({ method: 'eth_chainId' }))
      setError('')
    } catch (failure) { setError(errorMessage(failure)) }
  }

  async function transact(action) {
    if (transactionLock.current || !canWrite) return false
    transactionLock.current = true
    setPending(true)
    setError('')
    setNotice('Подтвердите транзакцию в кошельке.')
    try {
      const writer = await getWriter(setup.client, window.ethereum, account)
      const tx = await action(writer)
      setNotice(`Ожидается подтверждение: ${tx.hash}`)
      await tx.wait()
      setNotice('Транзакция подтверждена.')
      setReady(false)
      setRevision(value => value + 1)
      return true
    } catch (failure) {
      setNotice('')
      setError(errorMessage(failure))
      return false
    } finally {
      transactionLock.current = false
      setPending(false)
    }
  }

  async function listCar(event) {
    event.preventDefault()
    const form = event.currentTarget
    const data = new FormData(form)
    try {
      const model = data.get('model').trim()
      const price = parseEther(data.get('price'))
      const deposit = parseEther(data.get('deposit'))
      if (!model || price <= 0n || deposit <= 0n) throw new Error('Укажите модель, положительную цену и залог.')
      if (await transact(writer => writer.registry.listCar(model, price, deposit))) form.reset()
    } catch (failure) { setError(errorMessage(failure)) }
  }

  async function book(car) {
    try {
      const duration = days[String(car.id)] ?? '1'
      const value = bookingValue(car, duration)
      await transact(writer => writer.escrow.bookCar(car.id, BigInt(duration), { value }))
    } catch (failure) { setError(errorMessage(failure)) }
  }

  return (
    <div className="App">
      <header>
        <div><p className="eyebrow">Локальная P2P-аренда</p><h1>TrustDrive</h1></div>
        <div className="wallet">
          {account ? <span className="wallet-info" title={account}>{short(account)}</span> :
            <button onClick={connectWallet} disabled={pending}>Подключить кошелёк</button>}
          {account && !correctNetwork && <button onClick={switchNetwork} disabled={pending}>Переключить сеть</button>}
        </div>
      </header>
      <main>
        <p>Оплата и залог хранятся в смарт-контракте до подтверждения возврата. Все суммы указаны в ETH.</p>
        <p className="muted">Учебная локальная сеть. Отмена, споры и завершение по таймауту пока не поддерживаются.</p>
        {(setup.error || error) && <div role="alert" className="message error">{setup.error || error}</div>}
        {notice && <div role="status" className="message">{notice}</div>}
        {account && !correctNetwork && <p role="alert">Для операций выберите сеть {config.chainId} в MetaMask.</p>}
        <section>
          <div className="section-heading"><h2>Каталог автомобилей</h2><button className="secondary" onClick={refresh} disabled={!setup.client || loading || pending}>{loading ? 'Загрузка…' : 'Обновить'}</button></div>
          {ready && snapshot.cars.length === 0 && <p>Пока нет автомобилей. Добавьте первый в форме ниже.</p>}
          <div className="catalog">
            {snapshot.cars.map(car => {
              const duration = days[String(car.id)] ?? '1'
              const validDays = /^[1-9]\d*$/.test(duration)
              return <article className="card" key={String(car.id)}>
                <span className="badge">{car.busy ? 'Занят' : 'Доступен'}</span>
                <h3>{car.model}</h3>
                <p className="muted">Автомобиль #{String(car.id)} · {sameAddress(car.owner, account) ? 'Ваш автомобиль' : short(car.owner)}</p>
                <p><strong>{formatEther(car.price)} ETH / день</strong></p>
                <p>Залог: {formatEther(car.deposit)} ETH</p>
                <label>Количество дней<input type="number" min="1" step="1" value={duration} onChange={event => setDays({ ...days, [String(car.id)]: event.target.value })} disabled={pending} /></label>
                <p>Всего с залогом: {validDays ? formatEther(bookingValue(car, duration)) : '—'} ETH</p>
                <button disabled={!canWrite || car.busy || sameAddress(car.owner, account) || !validDays} onClick={() => book(car)}>Забронировать</button>
              </article>
            })}
          </div>
        </section>
        <section>
          <h2>Добавить автомобиль</h2>
          <form onSubmit={listCar} className="listing-form">
            <label>Модель<input name="model" required maxLength="120" placeholder="Toyota Camry" disabled={!canWrite} /></label>
            <label>Цена за день, ETH<input name="price" inputMode="decimal" required placeholder="0.01" disabled={!canWrite} /></label>
            <label>Залог, ETH<input name="deposit" inputMode="decimal" required placeholder="0.1" disabled={!canWrite} /></label>
            <button disabled={!canWrite}>Опубликовать</button>
          </form>
          {!account && <p className="muted">Подключите кошелёк, чтобы публиковать автомобили и оформлять аренду.</p>}
        </section>
        {account && <section>
          <h2>Мои аренды</h2>
          {ready && snapshot.rentals.length === 0 && <p>У этого аккаунта пока нет аренд.</p>}
          <div className="catalog">{snapshot.rentals.filter(rental => sameAddress(rental.owner, account) || sameAddress(rental.renter, account)).map(rental => {
            const owner = sameAddress(rental.owner, account)
            return <article className="card" key={String(rental.id)}>
              <span className="badge">{statuses[rental.status]}</span>
              <h3>Аренда #{String(rental.id)} · авто #{String(rental.carId)}</h3>
              <p>{owner ? 'Вы владелец' : 'Вы арендатор'} · {String(rental.days)} дн.</p>
              <p>Оплата: {formatEther(rental.payment)} ETH</p>
              <p>Залог: {formatEther(rental.deposit)} ETH</p>
              {owner && rental.status === 1 && <button disabled={!canWrite} onClick={() => transact(writer => writer.escrow.confirmHandover(rental.id))}>Подтвердить выдачу</button>}
              {!owner && rental.status === 2 && <button disabled={!canWrite} onClick={() => transact(writer => writer.escrow.requestReturn(rental.id))}>Заявить возврат</button>}
              {owner && rental.status === 3 && <button disabled={!canWrite} onClick={() => transact(writer => writer.escrow.confirmReturn(rental.id))}>Подтвердить возврат</button>}
            </article>
          })}</div>
          <div className="withdraw"><p>Доступно к выводу: <strong>{formatEther(snapshot.balance)} ETH</strong></p><button disabled={!canWrite || snapshot.balance === 0n} onClick={() => transact(writer => writer.escrow.withdraw())}>Вывести средства</button></div>
        </section>}
      </main>
    </div>
  )
}

export default App
