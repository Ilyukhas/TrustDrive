import { toEvidence } from './conditionForm'
import { parseClaim, parseResponse } from './disputeForm'
import { formatEther } from 'ethers'
import PhotoPicker from './PhotoPicker'
import { usePhotos } from './usePhotos'

export function OpenDisputeForm({ rental, isOwner, canWrite, pending, send, onError, onClose }) {
  const photos = usePhotos()

  async function submit(event) {
    event.preventDefault()
    const fields = new FormData(event.currentTarget)
    let claim
    let evidence
    try {
      claim = parseClaim(fields, rental)
      evidence = toEvidence(photos.items)
    } catch (failure) {
      onError(failure.message || 'Проверьте данные спора.')
      return
    }
    if (await send(({ escrow }) => escrow.openDisputeWithEvidence(rental.id, claim, 0, evidence))) onClose()
  }

  return (
    <form className="inline-form" onChange={() => onError('')} onSubmit={submit}>
      <h4>Открыть спор</h4>
      <label>Причина спора<textarea name="description" rows="3" required maxLength="4000" disabled={pending} /></label>
      <PhotoPicker photos={photos} disabled={pending} label="Доказательства" withDescriptions />
      {isOwner ? (
        <label>Компенсация из залога, ETH<input name="requestedCompensation" inputMode="decimal" defaultValue="0" disabled={pending} /><small>Не больше {formatEther(rental.deposit)} ETH</small></label>
      ) : (
        <label>Сумма возврата оплаты, ETH<input name="requestedRefund" inputMode="decimal" defaultValue="0" disabled={pending} /><small>Не больше {formatEther(rental.payment)} ETH</small></label>
      )}
      <div className="card-actions">
        <button disabled={!canWrite || !photos.ready}>Отправить спор</button>
        <button type="button" className="secondary" disabled={pending} onClick={onClose}>Отмена</button>
      </div>
    </form>
  )
}

export function ResponseForm({ rentalId, canWrite, pending, send, onError }) {
  const photos = usePhotos()

  async function submit(event) {
    event.preventDefault()
    let response
    let evidence
    try {
      response = parseResponse(new FormData(event.currentTarget)).response
      evidence = toEvidence(photos.items)
    } catch (failure) {
      onError(failure.message)
      return
    }
    await send(({ disputeResolver }) => disputeResolver.submitResponseWithEvidence(rentalId, response, evidence))
  }

  return (
    <form className="inline-form" onChange={() => onError('')} onSubmit={submit}>
      <h4>Ответить на спор</h4>
      <label>Ваш ответ<textarea name="response" rows="3" required maxLength="4000" disabled={pending} /></label>
      <PhotoPicker photos={photos} disabled={pending} label="Доказательства" withDescriptions />
      <button disabled={!canWrite || !photos.ready}>Отправить ответ</button>
    </form>
  )
}
