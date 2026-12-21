import { useEffect, useState } from 'react'
import { BrowserProvider, formatEther, parseEther } from 'ethers'
import { bookingValue, createClient, getWriter, loadSnapshot, sameAddress } from './drive'
import './App.css'

const config = {
  rpcUrl: import.meta.env.VITE_RPC_URL || 'http://127.0.0.1:8545',
  chainId: import.meta.env.VITE_CHAIN_ID || '31337',
  registry: import.meta.env.VITE_REGISTRY_ADDRESS || '',
  escrow: import.meta.env.VITE_ESCROW_ADDRESS || '',
}

const networkId = '0x' + BigInt(config.chainId).toString(16)

let client
try {
  client = createClient(config)
} catch {
  client = null
}

const statuses = ['', '\u0417\u0430\u0431\u0440\u043e\u043d\u0438\u0440\u043e\u0432\u0430\u043d\u043e', '\u0412\u044b\u0434\u0430\u043d\u043e', '\u041e\u0436\u0438\u0434\u0430\u0435\u0442 \u0432\u043e\u0437\u0432\u0440\u0430\u0442\u0430', '\u0417\u0430\u0432\u0435\u0440\u0448\u0435\u043d\u043e']

function App() {
  const [account, setAccount] = useState(null)
  const [chainId, setChainId] = useState('')
  const [result, setResult] = useState(null)
  const [version, setVersion] = useState(0)
  const [days, setDays] = useState({})
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const correctNetwork = chainId === networkId
  const loaded = result?.account === account && result.version === version
  const loading = Boolean(client && !loaded)
  const canWrite = Boolean(account && correctNetwork && loaded && result.data && !pending)
  const cars = result?.data?.cars ?? []
  const myData = result?.account === account ? result.data : null
  const rentals = myData?.rentals ?? []
  const balance = myData?.balance ?? 0n

  const connectWallet = async () => {
    if (window.ethereum) {
      try {
        const provider = new BrowserProvider(window.ethereum);
        const accounts = await provider.send("eth_requestAccounts", []);
        setAccount(accounts[0]);
      } catch (error) {
        console.error("Ошибка подключения:", error);
      }
    } else {
      alert("Установите расширение MetaMask!");
    }
  };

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
            chainName: 'TrustDrive \u2014 \u043b\u043e\u043a\u0430\u043b\u044c\u043d\u0430\u044f \u0441\u0435\u0442\u044c',
            rpcUrls: [config.rpcUrl],
            nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
          }],
        })

        await wallet.request({ method: 'wallet_switchEthereumChain', params })
      }

      setChainId(await wallet.request({ method: 'eth_chainId' }))
    } catch {
      setError('\u041d\u0435 \u0443\u0434\u0430\u043b\u043e\u0441\u044c \u043f\u0435\u0440\u0435\u043a\u043b\u044e\u0447\u0438\u0442\u044c \u0441\u0435\u0442\u044c.')
    }
  }

  async function send(action) {
    if (!canWrite) return false

    setPending(true)
    setError('')
    setNotice('\u041f\u043e\u0434\u0442\u0432\u0435\u0440\u0434\u0438\u0442\u0435 \u043e\u043f\u0435\u0440\u0430\u0446\u0438\u044e \u0432 \u043a\u043e\u0448\u0435\u043b\u044c\u043a\u0435.')

    try {
      const writer = await getWriter(client, window.ethereum, account)
      const tx = await action(writer)

      setNotice('\u0416\u0434\u0451\u043c \u043f\u043e\u0434\u0442\u0432\u0435\u0440\u0436\u0434\u0435\u043d\u0438\u044f \u0441\u0435\u0442\u0438.')
      await tx.wait()

      setNotice('\u041e\u043f\u0435\u0440\u0430\u0446\u0438\u044f \u0432\u044b\u043f\u043e\u043b\u043d\u0435\u043d\u0430.')
      refresh()
      return true
    } catch (failure) {
      setNotice('')
      if (failure.code === 4001 || failure.code === 'ACTION_REJECTED') {
        setError('\u041e\u043f\u0435\u0440\u0430\u0446\u0438\u044f \u043e\u0442\u043c\u0435\u043d\u0435\u043d\u0430.')
      } else {
        setError('\u041d\u0435 \u0443\u0434\u0430\u043b\u043e\u0441\u044c \u0432\u044b\u043f\u043e\u043b\u043d\u0438\u0442\u044c \u043e\u043f\u0435\u0440\u0430\u0446\u0438\u044e.')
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

    try {
      price = parseEther(fields.get('price').trim().replace(',', '.'))
      deposit = parseEther(fields.get('deposit').trim().replace(',', '.'))

      if (!model || price <= 0n || deposit <= 0n) throw new Error()
    } catch {
      setNotice('')
      setError('\u041f\u0440\u043e\u0432\u0435\u0440\u044c\u0442\u0435 \u043c\u043e\u0434\u0435\u043b\u044c, \u0446\u0435\u043d\u0443 \u0438 \u0437\u0430\u043b\u043e\u0433.')
      return
    }

    const added = await send(({ registry }) => registry.listCar(model, price, deposit))
    if (added) form.reset()
  }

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
            {'\u041f\u0435\u0440\u0435\u043a\u043b\u044e\u0447\u0438\u0442\u044c \u0441\u0435\u0442\u044c'}
          </button>
        )}
      </header>

      <main>
        {!client && (
          <p className="message error" role="alert">
            {'\u0420\u0430\u0437\u0432\u0435\u0440\u043d\u0438\u0442\u0435 \u043a\u043e\u043d\u0442\u0440\u0430\u043a\u0442\u044b \u0438 \u0432\u044b\u043f\u043e\u043b\u043d\u0438\u0442\u0435 npm run configure.'}
          </p>
        )}
        {loaded && !result.data && (
          <p className="message error" role="alert">
            {'\u041d\u0435 \u0443\u0434\u0430\u043b\u043e\u0441\u044c \u0437\u0430\u0433\u0440\u0443\u0437\u0438\u0442\u044c \u0434\u0430\u043d\u043d\u044b\u0435. \u041f\u0440\u043e\u0432\u0435\u0440\u044c\u0442\u0435 Anvil \u0438 \u0430\u0434\u0440\u0435\u0441\u0430 \u043a\u043e\u043d\u0442\u0440\u0430\u043a\u0442\u043e\u0432.'}
          </p>
        )}
        {error && <p className="message error" role="alert">{error}</p>}
        {notice && <p className="message" role="status">{notice}</p>}

        <section>
          <div className="section-heading">
            <h2>{'\u041a\u0430\u0442\u0430\u043b\u043e\u0433 \u0430\u0432\u0442\u043e\u043c\u043e\u0431\u0438\u043b\u0435\u0439'}</h2>
            <button onClick={refresh} disabled={!client || loading || pending}>
              {loading ? '\u0417\u0430\u0433\u0440\u0443\u0437\u043a\u0430\u2026' : '\u041e\u0431\u043d\u043e\u0432\u0438\u0442\u044c'}
            </button>
          </div>

          {loaded && result.data && cars.length === 0 && (
            <p>{'\u041f\u043e\u043a\u0430 \u043d\u0435\u0442 \u0430\u0432\u0442\u043e\u043c\u043e\u0431\u0438\u043b\u0435\u0439.'}</p>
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
                  <h3>{car.model}</h3>
                  <p>{car.busy ? '\u0417\u0430\u043d\u044f\u0442' : '\u0414\u043e\u0441\u0442\u0443\u043f\u0435\u043d'}</p>
                  {ownCar && <p>{'\u0412\u0430\u0448 \u0430\u0432\u0442\u043e\u043c\u043e\u0431\u0438\u043b\u044c'}</p>}
                  <p>{formatEther(car.price)}{' ETH \u0432 \u0434\u0435\u043d\u044c'}</p>
                  <p>{'\u0417\u0430\u043b\u043e\u0433: '}{formatEther(car.deposit)} ETH</p>

                  <label>
                    {'\u041a\u043e\u043b\u0438\u0447\u0435\u0441\u0442\u0432\u043e \u0434\u043d\u0435\u0439'}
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
                    <p>{'\u0412\u0441\u0435\u0433\u043e \u0441 \u0437\u0430\u043b\u043e\u0433\u043e\u043c: '}{formatEther(total)} ETH</p>
                  )}

                  <button
                    disabled={!canWrite || car.busy || ownCar || !validDays}
                    onClick={() => send(({ escrow }) => escrow.bookCar(car.id, BigInt(duration), { value: total }))}
                  >
                    {'\u0417\u0430\u0431\u0440\u043e\u043d\u0438\u0440\u043e\u0432\u0430\u0442\u044c'}
                  </button>
                </article>
              )
            })}
          </div>
        </section>

        <section>
          <h2>{'\u0414\u043e\u0431\u0430\u0432\u0438\u0442\u044c \u0430\u0432\u0442\u043e\u043c\u043e\u0431\u0438\u043b\u044c'}</h2>

          <form className="listing-form" onSubmit={addCar}>
            <label>
              {'\u041c\u043e\u0434\u0435\u043b\u044c'}
              <input name="model" maxLength={120} required disabled={!canWrite} />
            </label>

            <label>
              {'\u0426\u0435\u043d\u0430 \u0437\u0430 \u0434\u0435\u043d\u044c, ETH'}
              <input name="price" inputMode="decimal" required disabled={!canWrite} />
            </label>

            <label>
              {'\u0417\u0430\u043b\u043e\u0433, ETH'}
              <input name="deposit" inputMode="decimal" required disabled={!canWrite} />
            </label>

            <button disabled={!canWrite}>
              {'\u041e\u043f\u0443\u0431\u043b\u0438\u043a\u043e\u0432\u0430\u0442\u044c'}
            </button>
          </form>
        </section>

        {account && (
          <section>
            <h2>{'\u041c\u043e\u0438 \u0430\u0440\u0435\u043d\u0434\u044b'}</h2>

            {loaded && result.data && rentals.length === 0 && (
              <p>{'\u041f\u043e\u043a\u0430 \u043d\u0435\u0442 \u0430\u0440\u0435\u043d\u0434.'}</p>
            )}

            <div className="catalog">
              {rentals.map(rental => {
                const owner = sameAddress(rental.owner, account)

                return (
                  <article className="card" key={String(rental.id)}>
                    <h3>{'\u0410\u0440\u0435\u043d\u0434\u0430 #'}{String(rental.id)}{' \u00b7 \u0430\u0432\u0442\u043e #'}{String(rental.carId)}</h3>
                    <p>{statuses[rental.status]}</p>
                    <p>{owner ? '\u0412\u044b \u0432\u043b\u0430\u0434\u0435\u043b\u0435\u0446' : '\u0412\u044b \u0430\u0440\u0435\u043d\u0434\u0430\u0442\u043e\u0440'}</p>
                    <p>{'\u0421\u0440\u043e\u043a: '}{String(rental.days)}{' \u0434\u043d.'}</p>
                    <p>{'\u041e\u043f\u043b\u0430\u0442\u0430: '}{formatEther(rental.payment)} ETH</p>
                    <p>{'\u0417\u0430\u043b\u043e\u0433: '}{formatEther(rental.deposit)} ETH</p>

                    {owner && rental.status === 1 && (
                      <button disabled={!canWrite} onClick={() => send(({ escrow }) => escrow.confirmHandover(rental.id))}>
                        {'\u041f\u043e\u0434\u0442\u0432\u0435\u0440\u0434\u0438\u0442\u044c \u0432\u044b\u0434\u0430\u0447\u0443'}
                      </button>
                    )}

                    {!owner && rental.status === 2 && (
                      <button disabled={!canWrite} onClick={() => send(({ escrow }) => escrow.requestReturn(rental.id))}>
                        {'\u0417\u0430\u043f\u0440\u043e\u0441\u0438\u0442\u044c \u0432\u043e\u0437\u0432\u0440\u0430\u0442'}
                      </button>
                    )}

                    {owner && rental.status === 3 && (
                      <button disabled={!canWrite} onClick={() => send(({ escrow }) => escrow.confirmReturn(rental.id))}>
                        {'\u041f\u043e\u0434\u0442\u0432\u0435\u0440\u0434\u0438\u0442\u044c \u0432\u043e\u0437\u0432\u0440\u0430\u0442'}
                      </button>
                    )}
                  </article>
                )
              })}
            </div>

            <div className="withdraw">
              <p>{'\u0414\u043e\u0441\u0442\u0443\u043f\u043d\u043e \u043a \u0432\u044b\u0432\u043e\u0434\u0443: '}{formatEther(balance)} ETH</p>
              <button disabled={!canWrite || balance === 0n} onClick={() => send(({ escrow }) => escrow.withdraw())}>
                {'\u0412\u044b\u0432\u0435\u0441\u0442\u0438 \u0441\u0440\u0435\u0434\u0441\u0442\u0432\u0430'}
              </button>
            </div>
          </section>
        )}
      </main>
    </div>
  )
}

export default App
