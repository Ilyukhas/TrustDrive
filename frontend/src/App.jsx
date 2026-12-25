import { useEffect, useState } from 'react'
import { BrowserProvider, formatEther, parseEther } from 'ethers'
import { errorMessage, bookingValue, createClient, getWriter, loadSnapshot, sameAddress } from './drive'
import './App.css'
import CarDetailsDialog, { CarPhoto } from './CarDetailsDialog'
import CarFormFields from './CarFormFields'
import { parseCarDetails } from './carDetails'
import { emptyFilters, filterCars } from './catalog'
import CatalogFilters from './CatalogFilters'
import RentalCard from './RentalCard'
import ArbiterPanel from './ArbiterPanel'
import DisputeCardDialog from './DisputeCardDialog'
import PhotoPicker from './PhotoPicker'
import { usePhotos } from './usePhotos'
import { isZeroAddress } from './format'

const config = {
  rpcUrl: import.meta.env.VITE_RPC_URL || 'http://127.0.0.1:8545',
  chainId: import.meta.env.VITE_CHAIN_ID || '31337',
  registry: import.meta.env.VITE_REGISTRY_ADDRESS || '',
  escrow: import.meta.env.VITE_ESCROW_ADDRESS || '',
  disputeResolver: import.meta.env.VITE_DISPUTE_RESOLVER_ADDRESS || '',
  vehicleCondition: import.meta.env.VITE_VEHICLE_CONDITION_ADDRESS || '',
  disputeView: import.meta.env.VITE_DISPUTE_VIEW_ADDRESS || '',
}

const networkId = '0x' + BigInt(config.chainId).toString(16)

let client
try {
  client = createClient(config)
} catch {
  client = null
}

const readPage = () => window.location.hash.slice(1)

function ListingForm({ canWrite, supportsDetails, pending, send, onError }) {
  const photos = usePhotos()
  const disabled = !canWrite || !supportsDetails

  async function addCar(event) {
    event.preventDefault()
    const form = event.currentTarget
    const fields = new FormData(form)
    const model = fields.get('model').trim()
    fields.set('photos', photos.urls.join('\n'))
    let price
    let deposit
    let details
    try {
      price = parseEther(fields.get('price').trim().replace(',', '.'))
      deposit = parseEther(fields.get('deposit').trim().replace(',', '.'))
      if (!model || new TextEncoder().encode(model).length > 120 || price <= 0n || deposit <= 0n) {
        throw new Error('Проверьте модель, цену и залог.')
      }
      details = parseCarDetails(fields)
    } catch (failure) {
      onError(failure.code ? 'Проверьте цену и залог.' : failure.message || 'Проверьте данные автомобиля.')
      return
    }
    if (await send(({ registry }) => registry.listCarWithDetails(model, price, deposit, details))) {
      form.reset()
      photos.reset()
    }
  }

  return (
      <form className="listing-form car-form" onSubmit={addCar}>
        <CarFormFields disabled={disabled} />
        <PhotoPicker photos={photos} disabled={disabled || pending} label="Фотографии автомобиля" />
        <button disabled={disabled || !photos.ready}>Опубликовать</button>
      </form>
  )
}

function App() {
  const [account, setAccount] = useState(null)
  const [chainId, setChainId] = useState('')
  const [result, setResult] = useState(null)
  const [version, setVersion] = useState(0)
  const [days, setDays] = useState({})
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [now, setNow] = useState(0n)
  const [selectedCarId, setSelectedCarId] = useState(null)
  const [disputeCardId, setDisputeCardId] = useState(null)
  const [hashPage, setHashPage] = useState(readPage)
  const [filters, setFilters] = useState(emptyFilters)

  const correctNetwork = chainId === networkId
  const loaded = result?.account === account && result.version === version
  const loading = Boolean(client && !loaded)
  const canWrite = Boolean(account && correctNetwork && loaded && result.data && !pending)
  const cars = result?.data?.cars ?? []
  const selectedCar = cars.find(car => String(car.id) === selectedCarId)
  const supportsDetails = result?.data?.supportsDetails === true
  const found = filterCars(cars, filters)
  const myData = result?.account === account ? result.data : null
  const rentals = myData?.rentals ?? []
  const disputes = myData?.disputes ?? []
  const balance = myData?.balance ?? 0n
  const chainNow = now || myData?.chainTimestamp || 0n
  const reviewPeriod = myData?.reviewPeriod ?? 0n
  const isArbiter = myData?.isArbiter === true
  const isBackupArbiter = myData?.isBackupArbiter === true

  const showArbiter = Boolean(account && (isArbiter || isBackupArbiter) && client?.disputeView)
  const pages = [['catalog', 'Каталог'], ['add', 'Добавить авто'], ['rentals', 'Мои аренды']]
  if (showArbiter) pages.push(['arbiter', 'Арбитр'])
  const page = pages.some(([name]) => name === hashPage) ? hashPage : 'catalog'

  useEffect(() => {
    const change = () => setHashPage(readPage())
    window.addEventListener('hashchange', change)
    return () => window.removeEventListener('hashchange', change)
  }, [])

  useEffect(() => {
    if (notice !== 'Операция выполнена.') return
    const timer = setTimeout(() => setNotice(''), 4000)
    return () => clearTimeout(timer)
  }, [notice])

  useEffect(() => {
    if (!client) return
    let active = true
    const update = async () => {
      try {
        const block = await client.provider.getBlock('latest')
        if (active && block) setNow(BigInt(block.timestamp))
      } catch {
        if (active) setNow(0n)
      }
    }
    update()
    const timer = setInterval(update, 15000)
    return () => {
      active = false
      clearInterval(timer)
    }
  }, [version])

  const connectWallet = async () => {
    if (window.ethereum) {
      try {
        const provider = new BrowserProvider(window.ethereum)
        const accounts = await provider.send('eth_requestAccounts', [])
        setAccount(accounts[0])
      } catch {
        setError('Не удалось подключить кошелёк. Попробуйте снова.')
      }
    } else {
      alert('Установите расширение MetaMask!')
    }
  }

  useEffect(() => {
    const wallet = window.ethereum
    if (!wallet) return
    let active = true
    function changeAccount(accounts) {
      if (!active) return
      setAccount(accounts[0] ?? null)
      setDisputeCardId(null)
      setError('')
      setNotice('')
    }
    function changeNetwork(id) { if (active) setChainId(id) }
    function disconnect() { changeAccount([]); changeNetwork('') }
    wallet.on?.('accountsChanged', changeAccount)
    wallet.on?.('chainChanged', changeNetwork)
    wallet.on?.('disconnect', disconnect)
    wallet.request({ method: 'eth_accounts' }).then(changeAccount).catch(disconnect)
    wallet.request({ method: 'eth_chainId' }).then(changeNetwork).catch(disconnect)
    return () => {
      active = false
      wallet.removeListener?.('accountsChanged', changeAccount)
      wallet.removeListener?.('chainChanged', changeNetwork)
      wallet.removeListener?.('disconnect', disconnect)
    }
  }, [])

  useEffect(() => {
    if (!client) return
    let ignore = false
    loadSnapshot(client, account)
        .then(data => { if (!ignore) setResult({ account, version, data }) })
        .catch(() => { if (!ignore) setResult({ account, version, data: null }) })
    return () => { ignore = true }
  }, [account, version])

  function refresh() {
    setError('')
    setVersion(value => value + 1)
  }

  useEffect(() => {
    if (!client) return
    const filter = {
      address: [config.registry, config.escrow, config.disputeResolver, config.vehicleCondition].filter(Boolean),
    }
    const onChange = () => setVersion(value => value + 1)
    client.provider.on(filter, onChange)
    return () => { client.provider.off(filter, onChange) }
  }, [])

  async function switchNetwork() {
    const wallet = window.ethereum
    setError('')
    try {
      const params = [{ chainId: networkId }]
      try {
        await wallet.request({ method: 'wallet_switchEthereumChain', params })
      } catch (failure) {
        if (failure.code !== 4902) throw failure
        await wallet.request({
          method: 'wallet_addEthereumChain',
          params: [{
            chainId: networkId,
            chainName: 'TrustDrive — локальная сеть',
            rpcUrls: [config.rpcUrl],
            nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
          }],
        })
        await wallet.request({ method: 'wallet_switchEthereumChain', params })
      }
      setChainId(await wallet.request({ method: 'eth_chainId' }))
    } catch {
      setError('Не удалось переключить сеть.')
    }
  }

  function showError(message) {
    if (message) setNotice('')
    setError(message)
  }

  async function send(action) {
    if (!canWrite) return false
    setPending(true)
    setError('')
    setNotice('Подтвердите операцию в кошельке.')
    try {
      const writer = await getWriter(client, window.ethereum, account)
      const tx = await action(writer)
      setNotice('Ждём подтверждения сети.')
      await tx.wait()
      setNotice('Операция выполнена.')
      refresh()
      return true
    } catch (failure) {
      console.error(failure)
      setNotice('')
      if (failure.code === 4001 || failure.code === 'ACTION_REJECTED') setError('Операция отменена.')
      else setError(errorMessage(failure))
      return false
    } finally {
      setPending(false)
    }
  }

  return (
      <div className="App">
        <header>
          <h1>TrustDrive</h1>
          {!account ? (
              <button onClick={connectWallet} className="connect-btn">Подключить кошелек</button>
          ) : (
              <div className="wallet-info"><span>Кошелек: {account.slice(0, 6)}...{account.slice(-4)}</span></div>
          )}
          {account && !correctNetwork && (
              <button onClick={switchNetwork} disabled={pending}>Переключить сеть</button>
          )}
        </header>

        <nav className="tabs" aria-label="Разделы сайта">
          {pages.map(([name, title]) => (
              <a key={name} href={`#${name}`} aria-current={page === name ? 'page' : undefined}>{title}</a>
          ))}
        </nav>

        <main>
          <div className="notifications">
            {!client && <p className="message error" role="alert">Сервис временно недоступен. Попробуйте позже.</p>}
            {loaded && !result.data && <p className="message error" role="alert">Не удалось загрузить данные. Обновите страницу.</p>}
            {error && <div className="message error" role="alert"><span>{error}</span><button type="button" className="notification-close" aria-label="Закрыть сообщение об ошибке" onClick={() => setError('')}>×</button></div>}
            {notice && <div className="message" role="status"><span>{notice}</span>{!pending && <button type="button" className="notification-close" aria-label="Закрыть уведомление" onClick={() => setNotice('')}>×</button>}</div>}
          </div>

          <section hidden={page !== 'catalog'}>
            <div className="section-heading">
              <h2>Каталог автомобилей</h2>
              {loading && <span className="muted">Загрузка…</span>}
            </div>
            {cars.length > 0 && <CatalogFilters filters={filters} onChange={setFilters} cars={cars} count={found.length} />}
            {loaded && result.data && cars.length === 0 && <p>Пока нет автомобилей.</p>}
            {cars.length > 0 && found.length === 0 && <p>Ничего не найдено.</p>}
            <div className="catalog">
              {found.map(car => {
                const id = String(car.id)
                const duration = days[id] ?? '1'
                const validDays = /^[1-9]\d*$/.test(duration)
                const total = validDays ? bookingValue(car, duration) : null
                const ownCar = sameAddress(car.owner, account)
                return (
                    <article key={id} className="card">
                      <CarPhoto key={car.photos[0] || 'empty'} src={car.photos[0]} title={[car.brand, car.model].filter(Boolean).join(' ')} />
                      <h3>{[car.brand, car.model].filter(Boolean).join(' ')}</h3>
                      <p className="muted">{[car.year || '', car.city].filter(Boolean).join(' · ') || 'Характеристики не указаны'}</p>
                      <button type="button" className="secondary" onClick={() => setSelectedCarId(id)}>Подробнее</button>
                      <p>{car.busy ? 'Занят' : 'Доступен'}</p>
                      {ownCar && <p>Ваш автомобиль</p>}
                      <p>{formatEther(car.price)} ETH в день</p>
                      <p>Залог: {formatEther(car.deposit)} ETH</p>
                      <label>
                        Количество дней
                        <input type="number" min="1" step="1" value={duration} disabled={pending}
                               onChange={event => setDays({ ...days, [id]: event.target.value })} />
                      </label>
                      {total !== null && <p>Всего с залогом: {formatEther(total)} ETH</p>}
                      <button disabled={!canWrite || car.busy || ownCar || !validDays}
                              onClick={() => send(({ escrow }) => escrow.bookCar(car.id, BigInt(duration), { value: total }))}>
                        Забронировать
                      </button>
                      {ownCar && (
                          <button className="secondary" disabled={!canWrite || car.busy}
                                  onClick={() => send(({ registry }) => registry.deactivateCar(car.id))}>
                            Снять с публикации
                          </button>
                      )}
                    </article>
                )
              })}
            </div>
          </section>

          <section hidden={page !== 'add'}>
            <h2>Добавить автомобиль</h2>
            {loaded && result.data && !supportsDetails && <p className="message">Публикация автомобилей временно недоступна.</p>}
            <ListingForm key={account} canWrite={canWrite} supportsDetails={supportsDetails} pending={pending} send={send} onError={showError} />
          </section>

          {!account && (
              <section hidden={page !== 'rentals'}>
                <h2>Мои аренды</h2>
                <p>Подключите кошелек, чтобы увидеть свои аренды.</p>
              </section>
          )}

          {account && (
              <section hidden={page !== 'rentals'}>
                <h2>Мои аренды</h2>
                {loaded && result.data && rentals.length === 0 && <p>Пока нет аренд.</p>}
                <div className="catalog rental-catalog">
                  {rentals.map(rental => (
                      <RentalCard key={`${account}-${rental.id}`} rental={rental} account={account} now={chainNow}
                                  arbiter={myData.arbiterAddr} hasResolver={Boolean(client.disputeResolver)}
                                  canWrite={canWrite} pending={pending} send={send} onError={showError} onShowDispute={setDisputeCardId} />
                  ))}
                </div>

                <div className="withdraw">
                  <p>Доступно к выводу: {formatEther(balance)} ETH</p>
                  <button disabled={!canWrite || balance === 0n} onClick={() => send(({ escrow }) => escrow.withdraw())}>
                    Вывести средства
                  </button>
                </div>
              </section>
          )}

          {showArbiter && (
              <div hidden={page !== 'arbiter'}>
                <ArbiterPanel key={account} client={client} account={account} roles={{ isArbiter, isBackupArbiter, reviewPeriod }}
                              legacy={disputes.filter(item => item.dispute && isZeroAddress(item.dispute.openedBy))}
                              now={chainNow} version={version} canWrite={canWrite} pending={pending} send={send}
                              onError={showError} onShowDispute={setDisputeCardId} />
              </div>
          )}

          {disputeCardId !== null && (
              <DisputeCardDialog key={String(disputeCardId)} client={client} rentalId={disputeCardId} version={version} onClose={() => setDisputeCardId(null)} />
          )}
          {selectedCar && <CarDetailsDialog key={selectedCarId} car={selectedCar} onClose={() => setSelectedCarId(null)} />}
        </main>
      </div>
  )
}

export default App