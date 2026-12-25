import { useEffect, useState } from 'react'
import { formatEther } from 'ethers'
import { errorMessage, loadDisputeQueue, sameAddress } from './drive'
import { canDecideDispute } from './rentalRules'
import { categories, formatTime } from './format'
import DecisionForm from './DecisionForm'

const queues = [
  [1, 'Ожидают ответа'],
  [2, 'Готовы для основного арбитра'],
  [3, 'Доступны резервному арбитру'],
  [4, 'Решённые'],
]

export default function ArbiterPanel({ client, account, roles, legacy, now, version, canWrite, pending, send, onError, onShowDispute }) {
  const [queue, setQueue] = useState(roles.isArbiter ? 2 : 3)
  const [state, setState] = useState({ queue: 0, items: [], error: '' })
  const loaded = state.queue === queue

  useEffect(() => {
    let active = true
    loadDisputeQueue(client, queue)
      .then(items => { if (active) setState({ queue, items, error: '' }) })
      .catch(failure => { if (active) setState({ queue, items: [], error: errorMessage(failure) }) })
    return () => { active = false }
  }, [client, queue, version, now])

  async function resolveLegacy(event, rentalId) {
    event.preventDefault()
    const value = new FormData(event.currentTarget).get('bps').trim()
    if (!/^\d+$/.test(value) || BigInt(value) > 10000n) {
      onError('Доля арендатора должна быть от 0 до 10000 bps.')
      return
    }
    await send(({ disputeResolver }) => disputeResolver.resolveDispute(rentalId, BigInt(value)))
  }

  return (
    <section>
      <h2>Экран арбитра</h2>
      <p className="muted">{roles.isArbiter ? 'Вы основной арбитр.' : 'Вы резервный арбитр.'} Решение определяет возврат оплаты и распределение залога.</p>
      <div className="tabs">
        {queues.map(([value, title]) => (
          <button key={value} type="button" className="small" aria-pressed={queue === value} onClick={() => setQueue(value)}>{title}</button>
        ))}
      </div>
      {!loaded && <p className="muted">Загрузка…</p>}
      {loaded && state.error && <p className="message error" role="alert">{state.error}</p>}
      {loaded && !state.error && state.items.length === 0 && <p>В этом разделе споров нет.</p>}
      {loaded && (
        <div className="catalog dispute-catalog">
          {state.items.map(item => {
            const { dispute } = item
            const own = sameAddress(item.owner, account) || sameAddress(item.renter, account)
            const backupAt = dispute.responseDeadline + roles.reviewPeriod
            return (
              <article className="card" key={String(item.id)}>
                <h3>Спор по аренде #{String(item.id)}</h3>
                <p>{[item.car.brand, item.car.model].filter(Boolean).join(' ')}</p>
                <p className="muted">{categories[item.category]}</p>
                <p>Оплата: {formatEther(item.payment)} ETH</p>
                <p>Залог: {formatEther(item.deposit)} ETH</p>
                <p className="muted">{dispute.responded ? 'Ответ получен.' : `Ответ до: ${formatTime(dispute.responseDeadline)}`}</p>
                <p className="muted">Резервный арбитр может принять решение с {formatTime(backupAt)}</p>
                <div className="card-actions">
                  <button type="button" onClick={() => onShowDispute(item.id)}>Карточка спора</button>
                </div>
                {!dispute.resolved && (canDecideDispute(item, account, roles, now)
                  ? <DecisionForm client={client} item={item} canWrite={canWrite} pending={pending} send={send} onError={onError} />
                  : <p className="message" role="status">
                      {own ? 'Вы участвуете в этой аренде и не можете решать спор.'
                        : roles.isBackupArbiter ? `Решение станет доступно ${formatTime(backupAt)}.`
                        : `Дождитесь ответа второй стороны или ${formatTime(dispute.responseDeadline)}.`}
                    </p>)}
              </article>
            )
          })}
        </div>
      )}
      {legacy.length > 0 && (
        <>
          <h3>Прежние споры без описания</h3>
          <div className="catalog dispute-catalog">
            {legacy.map(item => (
              <article className="card" key={String(item.id)}>
                <h3>Аренда #{String(item.id)}</h3>
                <form className="inline-form" onSubmit={event => resolveLegacy(event, item.id)}>
                  <label>Доля залога арендатору (10000 = 100%)<input name="bps" type="number" min="0" max="10000" step="1" defaultValue="10000" disabled={pending} /></label>
                  <button disabled={!canWrite || !canDecideDispute(item, account, roles, now)}>Решить спор</button>
                </form>
              </article>
            ))}
          </div>
        </>
      )}
    </section>
  )
}
