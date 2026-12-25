import { useEffect, useState } from 'react'
import { BrowserProvider, formatEther, parseEther } from 'ethers'
import { errorMessage, bookingValue, createClient, getWriter, loadSnapshot, sameAddress, timeoutDeadline } from './drive'
import './App.css'
import CarDetailsDialog, { CarPhoto } from './CarDetailsDialog'
import CarFormFields from './CarFormFields'
import { parseCarDetails } from './carDetails'

const config = {
  rpcUrl: import.meta.env.VITE_RPC_URL || 'http://127.0.0.1:8545',
  chainId: import.meta.env.VITE_CHAIN_ID || '31337',
  registry: import.meta.env.VITE_REGISTRY_ADDRESS || '',
  escrow: import.meta.env.VITE_ESCROW_ADDRESS || '',
  disputeResolver: import.meta.env.VITE_DISPUTE_RESOLVER_ADDRESS || '',
}

const networkId = '0x' + BigInt(config.chainId).toString(16)

let client
try {
  client = createClient(config)
} catch {
  client = null
}

const statuses = [
  '',
  'Забронировано',
  'Выдано',
  'Ожидает возврата',
  'Завершено',
  'Отменено',
  'Спор',
  'Ожидает подтверждения получения',
]

const STATUS_BOOKED = 1
const STATUS_ACTIVE = 2
const STATUS_RETURN_REQUESTED = 3
const STATUS_AWAITING_RECEIPT = 7

function App() {
  const [account, setAccount] = useState(null)
  const [chainId, setChainId] = useState('')
  const [result, setResult] = useState(null)
  const [version, setVersion] = useState(0)
  const [days, setDays] = useState({})
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [shares, setShares] = useState({})
  const [now, setNow] = useState(0n)
  const [selectedCarId, setSelectedCarId] = useState(null)

  const correctNetwork = chainId === networkId
  const loaded = result?.account === account && result.version === version
  const loading = Boolean(client && !loaded)
  const canWrite = Boolean(account && correctNetwork && loaded && result.data && !pending)
  const cars = result?.data?.cars ?? []
  const selectedCar = cars.find(car => String(car.id) === selectedCarId)
  const supportsDetails = result?.data?.supportsDetails === true
  const myData = result?.account === account ? result.data : null
  const rentals = myData?.rentals ?? []
  const balance = myData?.balance ?? 0n

  useEffect(() => {
    const update = () => setNow(BigInt(Math.floor(Date.now() / 1000)))
    update()
    const timer = setInterval(update, 15000)
    return () => clearInterval(timer)
  }, [])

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
      if (active) setAccount(accounts[0] ?? null)
    }

    function changeNetwork(id) {
      if (active) setChainId(id)
    }

    function disconnect() {
      changeAccount([])
      changeNetwork('')
    }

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
        .then(data => {
          if (!ignore) setResult({ account, version, data })
        })
        .catch(() => {
          if (!ignore) setResult({ account, version, data: null })
        })

    return () => {
      ignore = true
    }
  }, [account, version])

  function refresh() {
    setError('')
    setVersion(value => value + 1)
  }

  useEffect(() => {
    if (!client) return
    const filter = {
      address: [config.registry, config.escrow, config.disputeResolver].filter(Boolean),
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
      setNotice('')
      if (failure.code === 4001 || failure.code === 'ACTION_REJECTED') {
        setError('Операция отменена.')
      } else {
        setError(errorMessage(failure))
      }
      return false
    } finally {
      setPending(false)
    }
  }

  async function addCar(event) {
    event.preventDefault()

    const form = event.currentTarget
    const fields = new FormData(form)
    const model = fields.get('model').trim()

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
      setNotice('')
      setError(failure.code ? 'Проверьте цену и залог.' : failure.message || 'Проверьте данные автомобиля.')
      return
    }

    const added = await send(({ registry }) => registry.listCarWithDetails(model, price, deposit, details))
    if (added) form.reset()
  }

  async function resolveDispute(rentalId) {
    const value = shares[String(rentalId)] ?? '10000'
    if (!/^\d+$/.test(value) || BigInt(value) > 10000n) {
      setError('Доля арендатора должна быть от 0 до 10000 bps.')
      return
    }
    const bps = BigInt(value)
    await send(async writer => {
      if (writer.disputeResolver) {
        return writer.disputeResolver.resolveDispute(rentalId, bps)
      }
      return writer.escrow.resolveDispute(rentalId, bps)
    })
  }

  const disputed = myData?.disputes ?? []

  return (
      <div className="App">
        <header>
          <h1>TrustDrive</h1>

          {!account ? (
              <button onClick={connectWallet} className="connect-btn">
                Подключить кошелек
              </button>
          ) : (
              <div className="wallet-info">
                <span>Кошелек: {account.slice(0, 6)}...{account.slice(-4)}</span>
              </div>
          )}

          {account && !correctNetwork && (
              <button onClick={switchNetwork} disabled={pending}>
                Переключить сеть
              </button>
          )}
        </header>

        <main>
          {!client && (
              <p className="message error" role="alert">
                Сервис временно недоступен. Попробуйте позже.
              </p>
          )}
          {loaded && !result.data && (
              <p className="message error" role="alert">
                Не удалось загрузить данные. Обновите страницу или попробуйте позже.
              </p>
          )}
          {error && <p className="message error" role="alert">{error}</p>}
          {notice && <p className="message" role="status">{notice}</p>}

          <section>
            <div className="section-heading">
              <h2>Каталог автомобилей</h2>
              {loading && <span className="muted">Загрузка…</span>}
            </div>

            {loaded && result.data && cars.length === 0 && (
                <p>Пока нет автомобилей.</p>
            )}

            <div className="catalog">
              {cars.map(car => {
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
                        <input
                            type="number"
                            min="1"
                            step="1"
                            value={duration}
                            disabled={pending}
                            onChange={event => setDays({ ...days, [id]: event.target.value })}
                        />
                      </label>

                      {total !== null && (
                          <p>Всего с залогом: {formatEther(total)} ETH</p>
                      )}

                      <button
                          disabled={!canWrite || car.busy || ownCar || !validDays}
                          onClick={() => send(({ escrow }) => escrow.bookCar(car.id, BigInt(duration), { value: total }))}
                      >
                        Забронировать
                      </button>

                      {ownCar && (
                          <button
                              className="secondary"
                              disabled={!canWrite || car.busy}
                              onClick={() => send(({ registry }) => registry.deactivateCar(car.id))}
                          >
                            Снять с публикации
                          </button>
                      )}
                    </article>
                )
              })}
            </div>
          </section>

          <section>
            <h2>Добавить автомобиль</h2>

            {loaded && result.data && !supportsDetails && (
              <p className="message">Публикация автомобилей временно недоступна.</p>
            )}
            <form className="listing-form car-form" onSubmit={addCar}>
              <CarFormFields disabled={!canWrite || !supportsDetails} />
              <button disabled={!canWrite || !supportsDetails}>Опубликовать</button>
            </form>
          </section>

          {account && (
              <section>
                <h2>Мои аренды</h2>

                {loaded && result.data && rentals.length === 0 && (
                    <p>Пока нет аренд.</p>
                )}

                <div className="catalog">
                  {rentals.map(rental => {
                    const owner = sameAddress(rental.owner, account)
                    const renter = sameAddress(rental.renter, account)
                    const id = String(rental.id)
                    const canClaimTimeout = rental.status === STATUS_RETURN_REQUESTED && renter
                    const deadline = rental.returnRequestedAt ? timeoutDeadline(rental.returnRequestedAt) : 0n
                    const timeoutReady = deadline > 0n && now >= deadline

                    return (
                        <article className="card" key={id}>
                          <h3>Аренда #{id} · авто #{String(rental.carId)}</h3>
                          <p>{statuses[rental.status] ?? 'Неизвестный статус'}</p>
                          <p>{owner ? 'Вы владелец' : 'Вы арендатор'}</p>
                          <p>Срок: {String(rental.days)} дн.</p>
                          <p>Оплата: {formatEther(rental.payment)} ETH</p>
                          <p>Залог: {formatEther(rental.deposit)} ETH</p>

                          {renter && rental.status === STATUS_BOOKED && (
                              <button
                                  disabled={!canWrite}
                                  onClick={() => send(({ escrow }) => escrow.cancelBooking(rental.id))}
                              >
                                Отменить бронь
                              </button>
                          )}

                          {owner && rental.status === STATUS_BOOKED && (
                              <button
                                  disabled={!canWrite}
                                  onClick={() => send(({ escrow }) => escrow.confirmHandover(rental.id))}
                              >
                                Подтвердить выдачу
                              </button>
                          )}

                          {renter && rental.status === STATUS_AWAITING_RECEIPT && (
                              <button
                                  disabled={!canWrite}
                                  onClick={() => send(({ escrow }) => escrow.confirmReceipt(rental.id))}
                              >
                                Подтвердить получение
                              </button>
                          )}

                          {renter && rental.status === STATUS_ACTIVE && (
                              <button
                                  disabled={!canWrite}
                                  onClick={() => send(({ escrow }) => escrow.requestReturn(rental.id))}
                              >
                                Запросить возврат
                              </button>
                          )}

                          {canClaimTimeout && (
                              <button
                                  disabled={!canWrite || (rental.returnRequestedAt > 0n && !timeoutReady)}
                                  onClick={() => send(({ escrow }) => escrow.claimReturnTimeout(rental.id))}
                              >
                                Завершить по таймауту
                              </button>
                          )}

                          {owner && rental.status === STATUS_RETURN_REQUESTED && (
                              <button
                                  disabled={!canWrite}
                                  onClick={() => send(({ escrow }) => escrow.confirmReturn(rental.id))}
                              >
                                Подтвердить возврат
                              </button>
                          )}

                          {(owner || renter) &&
                              [STATUS_BOOKED, STATUS_AWAITING_RECEIPT, STATUS_ACTIVE, STATUS_RETURN_REQUESTED].includes(rental.status) && (
                                  <button
                                      className="secondary"
                                      disabled={!canWrite}
                                      onClick={() => send(({ escrow }) => escrow.openDispute(rental.id))}
                                  >
                                    Открыть спор
                                  </button>
                              )}
                        </article>
                    )
                  })}
                </div>

                <div className="withdraw">
                  <p>Доступно к выводу: {formatEther(balance)} ETH</p>
                  <button disabled={!canWrite || balance === 0n} onClick={() => send(({ escrow }) => escrow.withdraw())}>
                    Вывести средства
                  </button>
                </div>
              </section>
          )}

          {account && disputed.length > 0 && (
              <section>
                <h2>Экран арбитра</h2>
                <p>Споры, ожидающие решения. Укажите долю залога арендатору в bps (10000 = 100%).</p>

                <div className="catalog">
                  {disputed.map(rental => {
                    const id = String(rental.id)
                    const bpsValue = shares[id] ?? '10000'

                    return (
                        <article className="card" key={id}>
                          <h3>Спор по аренде #{id}</h3>
                          <p>Авто #{String(rental.carId)}</p>
                          <p>Оплата: {formatEther(rental.payment)} ETH</p>
                          <p>Залог: {formatEther(rental.deposit)} ETH</p>

                          <label>
                            Доля арендатора (0–10000 bps)
                            <input
                                type="number"
                                min="0"
                                max="10000"
                                step="1"
                                value={bpsValue}
                                disabled={pending}
                                onChange={event => setShares({ ...shares, [id]: event.target.value })}
                            />
                          </label>

                          <button
                              disabled={!canWrite}
                              onClick={() => resolveDispute(rental.id)}
                          >
                            Решить спор
                          </button>
                        </article>
                    )
                  })}
                </div>
              </section>
          )}
          {selectedCar && <CarDetailsDialog key={selectedCarId} car={selectedCar} onClose={() => setSelectedCarId(null)} />}
        </main>
      </div>
  )
}

export default App
