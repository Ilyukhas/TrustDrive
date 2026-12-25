import { useEffect, useRef, useState } from 'react'
import { formatEther } from 'ethers'
import { errorMessage, loadDisputeCard, sameAddress } from './drive'
import { categories, formatTime, statuses } from './format'
import { photoUrl } from './carDetails'
import { ConditionView } from './ConditionReport'
import PhotoGallery from './PhotoGallery'

export default function DisputeCardDialog({ client, rentalId, version, onClose }) {
  const dialog = useRef(null)
  const [state, setState] = useState({ card: null, error: '' })
  const { card, error } = state

  useEffect(() => {
    const element = dialog.current
    element.showModal()
    return () => element.close()
  }, [])

  useEffect(() => {
    let active = true
    loadDisputeCard(client, rentalId)
      .then(loaded => { if (active) setState({ card: loaded, error: '' }) })
      .catch(failure => { if (active) setState(previous => ({ ...previous, error: errorMessage(failure) })) })
    return () => { active = false }
  }, [client, rentalId, version])

  return (
    <dialog ref={dialog} className="car-dialog" aria-labelledby="dispute-title" onCancel={onClose}>
      <div className="car-dialog-content">
        <div className="car-dialog-heading">
          <h2 id="dispute-title">Спор по аренде #{String(rentalId)}</h2>
          <button type="button" className="secondary" onClick={onClose}>Закрыть</button>
        </div>
        {error && <p className="message error" role="alert">{error}</p>}
        {!card && !error && <p className="muted">Загрузка…</p>}
        {card && <CardBody card={card} />}
      </div>
    </dialog>
  )
}

function CardBody({ card }) {
  const { car, dispute } = card
  const opponent = sameAddress(dispute.openedBy, card.owner) ? 'арендатора' : 'владельца'
  const legacyUri = (uri, list) => (list.length || !uri ? list : [{ uri, description: '' }])
  const renterTotal = dispute.paymentRefund + card.deposit - dispute.ownerCompensation
  const ownerTotal = card.payment - dispute.paymentRefund + dispute.ownerCompensation
  const spec = (title, value) => <div><dt>{title}</dt><dd>{value || 'Не указано'}</dd></div>

  return (
    <>
      <span className="badge">{dispute.resolved ? 'Спор решён' : statuses[card.status]}</span>

      <h3>{[car.brand, car.model].filter(Boolean).join(' ')}</h3>
      <dl className="car-specs">
        {spec('Год выпуска', car.year)}
        {spec('Номер', car.plate)}
        {spec('Город', car.city)}
        {spec('Коробка передач', car.transmission)}
        {spec('Топливо', car.fuel)}
        {spec('Количество мест', car.seats)}
      </dl>
      {car.description && <p className="car-description">{car.description}</p>}
      <PhotoGallery items={car.photos.filter(photoUrl)} />

      <h3>Участники и условия</h3>
      <dl className="car-specs">
        {spec('Владелец', card.owner)}
        {spec('Арендатор', card.renter)}
        {spec('Инициатор спора', `${sameAddress(dispute.openedBy, card.owner) ? 'Владелец' : 'Арендатор'} ${dispute.openedBy}`)}
        {spec('Срок аренды', `${card.days} дн.`)}
        {spec('Оплата', `${formatEther(card.payment)} ETH`)}
        {spec('Залог', `${formatEther(card.deposit)} ETH`)}
        {spec('Бронь', formatTime(card.bookedAt))}
        {spec('Передать до', formatTime(card.handoverDeadline))}
        {spec('Передан', formatTime(card.startedAt))}
        {spec('Вернуть до', formatTime(card.expectedReturnAt))}
        {spec('Возврат запрошен', formatTime(card.returnRequestedAt))}
        {spec('Спор открыт', formatTime(card.openedAt))}
        {spec('Срок ответа', formatTime(dispute.responseDeadline))}
        {card.requiresCondition && spec('Фактический возврат', card.vehicleReturned ? 'Подтверждён' : card.startedAt > 0n ? 'Не подтверждён' : 'Автомобиль не передавался')}
      </dl>

      <h3>Претензия: {categories[card.category]}</h3>
      <p className="car-description">{dispute.claim.description}</p>
      <p>Требует вернуть из оплаты: {formatEther(dispute.claim.requestedRefund)} ETH</p>
      <p>Требует компенсацию из залога: {formatEther(dispute.claim.requestedCompensation)} ETH</p>
      <PhotoGallery items={legacyUri(dispute.claim.evidenceURI, card.claimEvidence)} empty="Доказательства не приложены." />

      <h3>Ответ {opponent}</h3>
      {dispute.responded ? (
        <>
          <p className="car-description">{dispute.response}</p>
          <p className="muted">{formatTime(card.respondedAt)}</p>
          <PhotoGallery items={legacyUri(dispute.responseEvidenceURI, card.responseEvidence)} empty="Доказательства не приложены." />
        </>
      ) : <p className="muted">Ответ не поступил.</p>}

      <h3>Акты</h3>
      {card.requiresCondition ? (
        <>
          <ConditionView title="Акт передачи" report={card.handoverReport} rental={card} />
          <ConditionView title="Акт возврата" report={card.returnReport} rental={card} />
        </>
      ) : <p className="muted">Модуль актов не подключён.</p>}

      <h3>Решение</h3>
      {dispute.resolved ? (
        <>
          <p className="car-description">{dispute.decision}</p>
          <p>Возврат оплаты арендатору: {formatEther(dispute.paymentRefund)} ETH</p>
          <p>Компенсация владельцу из залога: {formatEther(dispute.ownerCompensation)} ETH</p>
          <p><strong>Итого арендатору: {formatEther(renterTotal)} ETH</strong></p>
          <p><strong>Итого владельцу: {formatEther(ownerTotal)} ETH</strong></p>
          <p className="car-owner">Арбитр: {card.decidedBy}. {formatTime(dispute.resolvedAt)}</p>
        </>
      ) : <p className="muted">Решение ещё не принято.</p>}
    </>
  )
}
