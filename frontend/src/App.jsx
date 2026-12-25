import { useEffect, useState } from 'react'
import { BrowserProvider, formatEther, parseEther } from 'ethers'
import { errorMessage, bookingValue, createClient, getWriter, loadSnapshot, sameAddress } from './drive'
import { rentalActions, canDecideDispute } from './rentalRules'
import { parseClaim, parseResponse, parseDecision } from './disputeForm'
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
  'Активно',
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

const formatTime = value => (value && value > 0n ? new Date(Number(value) * 1000).toLocaleString('ru-RU') : '—')
const isZeroAddress = value => !value || /^0x0+$/i.test(value)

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
  const [disputeFormId, setDisputeFormId] = useState(null)

  const correctNetwork = chainId === networkId
  const loaded = result?.account === account && result.version === version
  const loading = Boolean(client && !loaded)
  const canWrite = Boolean(account && correctNetwork && loaded && result.data && !pending)
  const cars = result?.data?.cars ?? []
  const selectedCar = cars.find(car => String(car.id) === selectedCarId)
  const supportsDetails = result?.data?.supportsDetails === true
  const myData = result?.account === account ? result.data : null
  const rentals = myData?.rentals ?? []
  const disputes = myData?.disputes ?? []
  const balance = myData?.balance ?? 0n
  const chainNow = now || myData?.chainTimestamp || 0n
  const reviewPeriod = myData?.reviewPeriod ?? 0n
  const isArbiter = myData?.isArbiter === true
  const isBackupArbiter = myData?.isBackupArbiter === true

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
      setDisputeFormId(null)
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
      console.error(failure)
      setNotice('')
      if (failure.code === 4001 || failure.code === 'ACTION_REJECTED') setError('Операция отменена.')
      else setError(errorMessage(failure))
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

  async function openDispute(event, rental) {
    event.preventDefault()
    const fields = new FormData(event.currentTarget)
    let claim
    try {
      claim = parseClaim(fields, rental)
    } catch (failure) {
      setNotice('')
      setError(failure.message || 'Проверьте данные спора.')
      return
    }
    const ok = await send(({ escrow }) => escrow.openDisputeWithDetails(rental.id, claim))
    if (ok) setDisputeFormId(null)
  }

  async function submitResponse(event, rentalId) {
    event.preventDefault()
    const fields = new FormData(event.currentTarget)
    let response
    try {
      response = parseResponse(fields)
    } catch (failure) {
      setNotice('')
      setError(failure.message)
      return
    }
    await send(({ disputeResolver }) => disputeResolver.submitResponse(rentalId, response.response, response.evidenceURI))
  }

  async function resolveDetailed(event, rental) {
    event.preventDefault()
    const fields = new FormData(event.currentTarget)
    let decision
    try {
      decision = parseDecision(fields, rental)
    } catch (failure) {
      setNotice('')
      setError(failure.message || 'Проверьте решение.')
      return
    }
    await send(({ disputeResolver }) =>
      disputeResolver.resolveDisputeWithAmounts(rental.id, decision.paymentRefund, decision.ownerCompensation, decision.decision),
    )
  }

  async function resolveLegacy(event, rentalId) {
    event.preventDefault()
    const fields = new FormData(event.currentTarget)
    const value = fields.get('bps').trim()
    if (!/^\d+$/.test(value) || BigInt(value) > 10000n) {
      setError('Доля арендатора должна быть от 0 до 10000 bps.')
      return
    }
    await send(({ disputeResolver }) => disputeResolver.resolveDispute(rentalId, BigInt(value)))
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

      <main>
        <div className="notifications">
        {!client && <p className="message error" role="alert">Сервис временно недоступен. Попробуйте позже.</p>}
        {loaded && !result.data && <p className="message error" role="alert">Не удалось загрузить данные. Обновите страницу.</p>}
        {error && <div className="message error" role="alert"><span>{error}</span><button type="button" className="notification-close" aria-label="Закрыть сообщение об ошибке" onClick={() => setError('')}>×</button></div>}
        {notice && <div className="message" role="status"><span>{notice}</span>{!pending && <button type="button" className="notification-close" aria-label="Закрыть уведомление" onClick={() => setNotice('')}>×</button>}</div>}
        </div>

        <section>
          <div className="section-heading">
            <h2>Каталог автомобилей</h2>
            {loading && <span className="muted">Загрузка…</span>}
          </div>
          {loaded && result.data && cars.length === 0 && <p>Пока нет автомобилей.</p>}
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

        <section>
          <h2>Добавить автомобиль</h2>
          {loaded && result.data && !supportsDetails && <p className="message">Публикация автомобилей временно недоступна.</p>}
          <form className="listing-form car-form" onSubmit={addCar}>
            <CarFormFields disabled={!canWrite || !supportsDetails} />
            <button disabled={!canWrite || !supportsDetails}>Опубликовать</button>
          </form>
        </section>

        {account && (
          <section>
            <h2>Мои аренды</h2>
            {loaded && result.data && rentals.length === 0 && <p>Пока нет аренд.</p>}
            <div className="catalog rental-catalog">
              {rentals.map(rental => {
                const {
                  owner, renter, handoverExpired, returnDeadline, canClaimHandover,
                  canConfirmHandover, canConfirmReceipt, canConfirmReturn, canClaimTimeout,
                  canForceOverdue, canOpenDispute, canRespond, overdue, lateReturn,
                } = rentalActions(rental, account, chainNow)
                const id = String(rental.id)
                const handoverDeadline = rental.handoverDeadline ?? 0n
                const expectedReturnAt = rental.expectedReturnAt ?? 0n
                const returnRequestedAt = rental.returnRequestedAt ?? 0n
                const dispute = rental.dispute

                return (
                  <article className="card" key={id}>
                    <h3>Аренда #{id} · авто #{String(rental.carId)}</h3>
                    <span className={`badge${overdue ? ' busy' : ''}`}>{statuses[rental.status] ?? 'Неизвестный статус'}</span>
                    <p className="muted">{owner ? 'Вы владелец' : 'Вы арендатор'}</p>
                    <p>Срок: {String(rental.days)} дн.</p>
                    <p>Оплата: {formatEther(rental.payment)} ETH</p>
                    <p>Залог: {formatEther(rental.deposit)} ETH</p>
                    <p className="muted">Бронь: {formatTime(rental.bookedAt)}</p>
                    {[STATUS_BOOKED, STATUS_AWAITING_RECEIPT].includes(rental.status) && <p className="muted">Передать до: {formatTime(handoverDeadline)}</p>}
                    {handoverExpired && [STATUS_BOOKED, STATUS_AWAITING_RECEIPT].includes(rental.status) && (
                      <p className="message" role="status">
                        Срок передачи истёк. Арендатор может отменить аренду с полным возвратом оплаты и залога. После отмены деньги доступны по кнопке «Вывести средства».
                      </p>
                    )}
                    {rental.startedAt > 0n && <p className="muted">Начало аренды: {formatTime(rental.startedAt)}</p>}
                    {expectedReturnAt > 0n && <p className="muted">Вернуть до: {formatTime(expectedReturnAt)}</p>}
                    {returnRequestedAt > 0n && <p className="muted">Возврат запрошен: {formatTime(returnRequestedAt)}{lateReturn && ' · с просрочкой'}</p>}
                    {rental.status === STATUS_RETURN_REQUESTED && <p className="muted">Подтвердить возврат до: {formatTime(returnDeadline)}</p>}
                    {overdue && <p className="message error" role="alert">Просрочка возврата</p>}
                    {rental.status === STATUS_ACTIVE && (
                      <p className="muted">При задержке больше суток удерживается 10% залога. Через 72 часа просрочки владелец может завершить аренду с удержанием 30% залога.</p>
                    )}

                    <div className="card-actions">
                    {renter && rental.status === STATUS_BOOKED && (
                      <button disabled={!canWrite} onClick={() => send(({ escrow }) => escrow.cancelBooking(rental.id))}>
                        Отменить бронь
                      </button>
                    )}
                    {canClaimHandover && (
                      <button disabled={!canWrite} onClick={() => send(({ escrow }) => escrow.claimHandoverTimeout(rental.id))}>
                        Вернуть деньги: передача просрочена
                      </button>
                    )}
                    {owner && rental.status === STATUS_BOOKED && (
                      <>
                        {canConfirmHandover && (
                          <button disabled={!canWrite} onClick={() => send(({ escrow }) => escrow.confirmHandover(rental.id))}>
                            Подтвердить передачу
                          </button>
                        )}
                        <button className="secondary" disabled={!canWrite} onClick={() => send(({ escrow }) => escrow.rejectBooking(rental.id))}>
                          Отклонить бронь
                        </button>
                      </>
                    )}
                    {canConfirmReceipt && (
                      <button disabled={!canWrite} onClick={() => send(({ escrow }) => escrow.confirmReceipt(rental.id))}>
                        Подтвердить получение
                      </button>
                    )}
                    {renter && rental.status === STATUS_ACTIVE && (
                      <button disabled={!canWrite} onClick={() => send(({ escrow }) => escrow.requestReturn(rental.id))}>
                        Запросить возврат
                      </button>
                    )}
                    {canClaimTimeout && (
                      <button disabled={!canWrite} onClick={() => send(({ escrow }) => escrow.claimReturnTimeout(rental.id))}>
                        Завершить по таймауту
                      </button>
                    )}
                    {canConfirmReturn && (
                      <button disabled={!canWrite} onClick={() => send(({ escrow }) => escrow.confirmReturn(rental.id))}>
                        Подтвердить возврат
                      </button>
                    )}
                    {canForceOverdue && (
                      <button className="secondary" disabled={!canWrite} onClick={() => send(({ escrow }) => escrow.forceOverdueReturn(rental.id))}>
                        Принудительно завершить просрочку
                      </button>
                    )}
                    {canOpenDispute && (
                      <button className="secondary" disabled={!canWrite} onClick={() => setDisputeFormId(id)}>
                        Открыть спор
                      </button>
                    )}
                    </div>

                    {canOpenDispute && disputeFormId === id && (
                      <form className="inline-form" onChange={() => setError('')} onSubmit={event => openDispute(event, rental)}>
                        <h4>Открыть спор</h4>
                        <label>Причина спора<textarea name="description" rows="3" required maxLength="4000" disabled={pending} /></label>
                        <label>Ссылка на доказательства<input name="evidenceURI" placeholder="Необязательно" disabled={pending} /></label>
                        <label>Возврат оплаты, ETH<input name="requestedRefund" inputMode="decimal" defaultValue="0" disabled={pending} /><small>Не больше {formatEther(rental.payment)} ETH</small></label>
                        <label>Компенсация из залога, ETH<input name="requestedCompensation" inputMode="decimal" defaultValue="0" disabled={pending} /><small>Не больше {formatEther(rental.deposit)} ETH</small></label>
                        <div className="card-actions">
                          <button disabled={!canWrite}>Отправить спор</button>
                          <button type="button" className="secondary" disabled={pending} onClick={() => setDisputeFormId(null)}>Отмена</button>
                        </div>
                      </form>
                    )}

                    {dispute && (
                      <div className="dispute-box">
                        <p><strong>Спор:</strong> {dispute.claim.description || 'без описания'}</p>
                        {dispute.claim.evidenceURI && <p>Доказательства: {dispute.claim.evidenceURI}</p>}
                        <p>Запрошен возврат: {formatEther(dispute.claim.requestedRefund)} ETH</p>
                        <p>Запрошена компенсация: {formatEther(dispute.claim.requestedCompensation)} ETH</p>
                        <p>Ответ до: {formatTime(dispute.responseDeadline)}</p>
                        {dispute.responded && (
                          <>
                            <p>Ответ: {dispute.response}</p>
                            {dispute.responseEvidenceURI && <p>Доказательства ответа: {dispute.responseEvidenceURI}</p>}
                          </>
                        )}
                        {dispute.resolved && (
                          <>
                            <p><strong>Решение:</strong> {dispute.decision}</p>
                            <p>Возврат оплаты: {formatEther(dispute.paymentRefund)} ETH</p>
                            <p>Компенсация владельцу: {formatEther(dispute.ownerCompensation)} ETH</p>
                            <p className="muted">Решено: {formatTime(dispute.resolvedAt)}</p>
                          </>
                        )}
                      </div>
                    )}

                    {canRespond && (
                      <form className="inline-form" onChange={() => setError('')} onSubmit={event => submitResponse(event, rental.id)}>
                        <h4>Ответить на спор</h4>
                        <label>Ваш ответ<textarea name="response" rows="3" required maxLength="4000" disabled={pending} /></label>
                        <label>Ссылка на доказательства<input name="responseEvidenceURI" placeholder="Необязательно" disabled={pending} /></label>
                        <button disabled={!canWrite}>Отправить ответ</button>
                      </form>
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

        {account && (isArbiter || isBackupArbiter) && disputes.length > 0 && (
          <section>
            <h2>Экран арбитра</h2>
            <p className="muted">{isArbiter ? 'Вы основной арбитр.' : 'Вы резервный арбитр.'} Решение определяет возврат оплаты и распределение залога.</p>
            <div className="catalog dispute-catalog">
              {disputes.map(item => {
                const dispute = item.dispute
                if (!dispute) return null
                const id = String(item.id)
                const legacy = isZeroAddress(dispute.openedBy)
                const responseDeadline = dispute.responseDeadline ?? 0n
                const canDecide = canDecideDispute(item, account, myData, chainNow)
                const ownDispute = sameAddress(item.owner, account) || sameAddress(item.renter, account)

                return (
                  <article className="card" key={id}>
                    <h3>Спор по аренде #{id}</h3>
                    <p>Авто #{String(item.carId)}</p>
                    <p>Оплата: {formatEther(item.payment)} ETH</p>
                    <p>Залог: {formatEther(item.deposit)} ETH</p>
                    {item.startedAt > 0n && <p className="muted">Начало аренды: {formatTime(item.startedAt)}</p>}
                    {item.expectedReturnAt > 0n && <p className="muted">Вернуть до: {formatTime(item.expectedReturnAt)}</p>}
                    {item.returnRequestedAt > 0n && <p className="muted">Возврат запрошен: {formatTime(item.returnRequestedAt)}</p>}
                    {legacy ? (
                      <form className="inline-form" onSubmit={event => resolveLegacy(event, item.id)}>
                        <p className="muted">Прежний спор без описания. Решение доступно основному арбитру.</p>
                        <label>Доля залога арендатору (10000 = 100%)<input name="bps" type="number" min="0" max="10000" step="1" defaultValue="10000" disabled={pending} /></label>
                        <button disabled={!canWrite || !canDecide}>Решить спор</button>
                      </form>
                    ) : (
                      <>
                        <div className="dispute-box">
                          <p><strong>Претензия:</strong> {dispute.claim.description}</p>
                          {dispute.claim.evidenceURI && <p>Доказательства: {dispute.claim.evidenceURI}</p>}
                          <p>Запрошен возврат: {formatEther(dispute.claim.requestedRefund)} ETH</p>
                          <p>Запрошена компенсация: {formatEther(dispute.claim.requestedCompensation)} ETH</p>
                          <p>Ответ до: {formatTime(responseDeadline)}</p>
                          {dispute.responded && <p>Ответ: {dispute.response}</p>}
                          {dispute.responseEvidenceURI && <p>Доказательства ответа: {dispute.responseEvidenceURI}</p>}
                          <p className="muted">Резервный арбитр может принять решение с {formatTime(responseDeadline + reviewPeriod)}</p>
                        </div>
                        {canDecide ? (
                          <form className="inline-form" onChange={() => setError('')} onSubmit={event => resolveDetailed(event, item)}>
                            <h4>Решение по спору</h4>
                            <label>Возврат оплаты, ETH<input name="paymentRefund" inputMode="decimal" defaultValue={formatEther(dispute.claim.requestedRefund)} disabled={pending} /><small>Не больше {formatEther(item.payment)} ETH</small></label>
                            <label>Компенсация владельцу, ETH<input name="ownerCompensation" inputMode="decimal" defaultValue={formatEther(dispute.claim.requestedCompensation)} disabled={pending} /><small>Не больше {formatEther(item.deposit)} ETH</small></label>
                            <label>Обоснование решения<textarea name="decision" rows="3" required maxLength="4000" disabled={pending} /></label>
                            <button disabled={!canWrite}>Зафиксировать решение</button>
                          </form>
                        ) : (
                          <p className="message" role="status">
                            {ownDispute ? 'Вы участвуете в этой аренде и не можете решать спор.'
                              : isBackupArbiter ? `Решение станет доступно ${formatTime(responseDeadline + reviewPeriod)}.`
                              : `Дождитесь ответа второй стороны или ${formatTime(responseDeadline)}.`}
                          </p>
                        )}
                      </>
                    )}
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
