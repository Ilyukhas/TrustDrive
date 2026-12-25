import { formatTime, isZeroAddress } from './format'
import { sameAddress } from './drive'
import { parseCondition } from './conditionForm'
import PhotoGallery from './PhotoGallery'
import PhotoPicker from './PhotoPicker'
import { usePhotos } from './usePhotos'

const role = (address, rental) => (sameAddress(address, rental.owner) ? 'владелец' : 'арендатор')

export function ConditionView({ title, report, rental }) {
  if (!report || isZeroAddress(report.submittedBy)) return <p className="muted">{title}: не составлен.</p>
  const authorIsOwner = sameAddress(report.submittedBy, rental.owner)
  const confirmed = report.ownerConfirmed && report.renterConfirmed
  return (
    <div className="dispute-box">
      <p><strong>{title}</strong></p>
      <p>Пробег: {String(report.mileage)} км</p>
      <p>Топливо: {report.fuel}%</p>
      <p>Повреждения и замечания: {report.damages || 'не указаны'}</p>
      <PhotoGallery items={report.photos} />
      <p>Составил: {role(report.submittedBy, rental)} {report.submittedBy}, {formatTime(report.recordedAt)}</p>
      {confirmed
        ? <p>Подтвердил: {authorIsOwner ? 'арендатор' : 'владелец'} {authorIsOwner ? rental.renter : rental.owner}, {formatTime(report.confirmedAt)}</p>
        : <p>Ждёт подтверждения: {authorIsOwner ? 'арендатор' : 'владелец'}.</p>}
    </div>
  )
}

export function ConditionForm({ title, minimumMileage = 0n, canWrite, pending, onError, onSubmit }) {
  const photos = usePhotos()

  function submit(event) {
    event.preventDefault()
    let condition
    try {
      condition = parseCondition(new FormData(event.currentTarget), minimumMileage)
    } catch (failure) {
      onError(failure.message)
      return
    }
    onSubmit({ ...condition, photos: photos.urls })
  }

  return (
    <form className="inline-form" onChange={() => onError('')} onSubmit={submit}>
      <h4>{title}</h4>
      <label>Пробег, км<input name="mileage" inputMode="numeric" required disabled={pending} /></label>
      <label>Уровень топлива, %<input name="fuel" type="number" min="0" max="100" step="1" required disabled={pending} /></label>
      <label>Повреждения и замечания<textarea name="damages" rows="3" maxLength={2000} disabled={pending} /></label>
      <PhotoPicker photos={photos} disabled={pending} />
      <small>После записи акт нельзя изменить. Проверьте данные перед отправкой.</small>
      <button disabled={!canWrite || !photos.ready}>Записать акт</button>
    </form>
  )
}
