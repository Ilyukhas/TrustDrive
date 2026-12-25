import { useEffect, useState } from 'react'
import { formatEther } from 'ethers'
import { errorMessage } from './drive'
import { parseAmounts, parseDecision } from './disputeForm'

export default function DecisionForm({ client, item, canWrite, pending, send, onError }) {
  const [refund, setRefund] = useState(() => formatEther(item.dispute.claim.requestedRefund))
  const [compensation, setCompensation] = useState(() => formatEther(item.dispute.claim.requestedCompensation))
  const [preview, setPreview] = useState({ key: '', data: null, error: '' })
  const key = `${refund}|${compensation}`
  const current = preview.key === key ? preview : null

  useEffect(() => {
    let active = true
    const load = async () => {
      const amounts = parseAmounts(refund, compensation, item)
      return client.disputeResolver.previewDecision(item.id, amounts.paymentRefund, amounts.ownerCompensation)
    }
    load()
      .then(data => { if (active) setPreview({ key: `${refund}|${compensation}`, data, error: '' }) })
      .catch(failure => {
        if (!active) return
        const message = failure.code ? errorMessage(failure) : failure.message
        setPreview({ key: `${refund}|${compensation}`, data: null, error: message })
      })
    return () => { active = false }
  }, [client, item, refund, compensation])

  async function submit(event) {
    event.preventDefault()
    let decision
    try {
      decision = parseDecision(new FormData(event.currentTarget), item)
    } catch (failure) {
      onError(failure.message || 'Проверьте решение.')
      return
    }
    await send(({ disputeResolver }) =>
      disputeResolver.resolveDisputeWithAmounts(item.id, decision.paymentRefund, decision.ownerCompensation, decision.decision))
  }

  const data = current?.data
  return (
    <form className="inline-form" onChange={() => onError('')} onSubmit={submit}>
      <h4>Решение по спору</h4>
      <label>Возврат оплаты, ETH<input name="paymentRefund" inputMode="decimal" value={refund} onChange={event => setRefund(event.target.value)} disabled={pending} /><small>Не больше {formatEther(item.payment)} ETH</small></label>
      <label>Компенсация владельцу, ETH<input name="ownerCompensation" inputMode="decimal" value={compensation} onChange={event => setCompensation(event.target.value)} disabled={pending} /><small>Не больше {formatEther(item.deposit)} ETH</small></label>
      {current?.error && <p className="message error" role="alert">{current.error}</p>}
      {data && (
        <table className="payout">
          <caption>Распределение средств</caption>
          <tbody>
            <tr><th scope="row">Возврат оплаты арендатору</th><td>{formatEther(data.renterPayment)} ETH</td></tr>
            <tr><th scope="row">Возврат залога арендатору</th><td>{formatEther(data.renterDeposit)} ETH</td></tr>
            <tr><th scope="row">Оплата владельцу</th><td>{formatEther(data.ownerPayment)} ETH</td></tr>
            <tr><th scope="row">Компенсация владельцу из залога</th><td>{formatEther(data.ownerDeposit)} ETH</td></tr>
            <tr className="total"><th scope="row">Итого арендатору</th><td>{formatEther(data.renterTotal)} ETH</td></tr>
            <tr className="total"><th scope="row">Итого владельцу</th><td>{formatEther(data.ownerTotal)} ETH</td></tr>
          </tbody>
        </table>
      )}
      <label>Обоснование решения<textarea name="decision" rows="3" required maxLength="4000" disabled={pending} /></label>
      <button disabled={!canWrite || !data}>Зафиксировать решение</button>
    </form>
  )
}
