import { useState } from 'react'
import { formatEther } from 'ethers'
import { sameAddress } from './drive'
import { isAgreed, rentalActions } from './rentalRules'
import { formatTime, isZeroAddress, statuses } from './format'
import { ConditionForm, ConditionView } from './ConditionReport'
import { OpenDisputeForm, ResponseForm } from './DisputeForms'
import RentalSteps from './RentalSteps'

export default function RentalCard({ rental, account, now, arbiter, hasResolver, canWrite, pending, send, onError, onShowDispute }) {
  const [disputing, setDisputing] = useState(false)
  const {
    owner, renter, handoverExpired, returnDeadline, canClaimHandover, canConfirmHandover, canConfirmReceipt,
    canConfirmReturn, canClaimTimeout, canForceOverdue, canOpenDispute, canRespond, overdue, lateReturn, awaitingCarReturn,
  } = rentalActions(rental, account, now)
  const id = String(rental.id)
  const { status, requiresCondition, dispute, handoverReport, returnReport } = rental
  const handing = status === 1 || status === 7
  const returning = status === 3
  const returnExpired = returning && now >= returnDeadline
  const arbiterInvolved = sameAddress(arbiter, rental.owner) || sameAddress(arbiter, rental.renter)
  const hasCard = dispute && !isZeroAddress(dispute.openedBy)

  const action = (text, call, secondary) => (
    <button type="button" className={secondary ? 'secondary' : undefined} disabled={!canWrite} onClick={() => send(call)}>{text}</button>
  )
  const wait = text => <p className="muted">{text}</p>

  function reportSteps(stage, report, title, canAct) {
    const written = Boolean(report && !isZeroAddress(report.submittedBy))
    const mine = written && (owner ? report.ownerConfirmed : report.renterConfirmed)
    return [
      {
        title: `Составить ${title}`,
        done: written,
        content: canAct && (
          <ConditionForm
            title={stage === 0 ? 'Акт передачи' : 'Акт возврата'}
            minimumMileage={stage === 1 && handoverReport ? handoverReport.mileage : 0n}
            canWrite={canWrite} pending={pending} onError={onError}
            onSubmit={c => send(({ vehicleCondition }) =>
              vehicleCondition.recordCondition(rental.id, stage, c.mileage, c.fuel, c.damages, c.photos))}
          />
        ),
      },
      {
        title: 'Подтверждение акта второй стороной',
        done: isAgreed(report),
        content: canAct && (mine
          ? wait('Ждём подтверждения второй стороны.')
          : <>
              <ConditionView title="Проверьте акт" report={report} rental={rental} />
              {action('Подтвердить акт', ({ vehicleCondition }) => vehicleCondition.confirmCondition(rental.id, stage))}
            </>),
      },
    ]
  }

  const handoverSteps = [
    ...(requiresCondition ? reportSteps(0, handoverReport, 'акт передачи', !handoverExpired) : []),
    {
      title: 'Владелец подтверждает передачу',
      done: status === 7,
      content: canConfirmHandover
        ? action('Подтвердить передачу', ({ escrow }) => escrow.confirmHandover(rental.id))
        : !handoverExpired && wait('Ждём владельца.'),
    },
    {
      title: 'Арендатор подтверждает получение',
      done: false,
      content: canConfirmReceipt
        ? action('Подтвердить получение', ({ escrow }) => escrow.confirmReceipt(rental.id))
        : !handoverExpired && wait('Ждём арендатора.'),
    },
  ]

  const returnSteps = [
    { title: 'Арендатор запрашивает возврат', done: true },
    ...(requiresCondition ? reportSteps(1, returnReport, 'акт возврата', true) : []),
    {
      title: 'Завершение аренды',
      done: false,
      content: <>
        {canConfirmReturn && action('Подтвердить возврат', ({ escrow }) => escrow.confirmReturn(rental.id))}
        {canClaimTimeout && action('Завершить по таймауту', ({ escrow }) => escrow.claimReturnTimeout(rental.id))}
        {!canConfirmReturn && !canClaimTimeout && wait(returnExpired ? 'Арендатор может завершить аренду по таймауту.' : 'Ждём подтверждения владельца.')}
      </>,
    },
  ]

  return (
    <article className="card">
      <h3>Аренда #{id} · {rental.carName || `авто #${rental.carId}`}</h3>
      <span className={`badge${overdue || awaitingCarReturn ? ' busy' : ''}`}>
        {awaitingCarReturn ? 'Деньги распределены, автомобиль не возвращён' : statuses[status] ?? 'Неизвестный статус'}
      </span>
      <p className="muted">{owner ? 'Вы владелец' : 'Вы арендатор'}</p>
      <p>Срок: {String(rental.days)} дн.</p>
      <p>Оплата: {formatEther(rental.payment)} ETH</p>
      <p>Залог: {formatEther(rental.deposit)} ETH</p>
      <p className="muted">Бронь: {formatTime(rental.bookedAt)}</p>
      {handing && <p className="muted">Передать до: {formatTime(rental.handoverDeadline)}</p>}
      {rental.startedAt > 0n && <p className="muted">Передан и принят: {formatTime(rental.startedAt)}</p>}
      {rental.expectedReturnAt > 0n && <p className="muted">Вернуть до: {formatTime(rental.expectedReturnAt)}</p>}
      {rental.returnRequestedAt > 0n && <p className="muted">Возврат запрошен: {formatTime(rental.returnRequestedAt)}{lateReturn && ' · с просрочкой'}</p>}
      {returning && (!requiresCondition || isAgreed(returnReport)) && <p className="muted">Подтвердить возврат до: {formatTime(returnDeadline)}</p>}
      {status === 4 && requiresCondition && rental.vehicleReturned && <p className="muted">Автомобиль возвращён.</p>}

      {handoverExpired && handing && (
        <p className="message" role="status">Срок передачи истёк. Аренду можно отменить с полным возвратом оплаты и залога арендатору.</p>
      )}
      {overdue && <p className="message error" role="alert">Просрочка возврата</p>}
      {status === 2 && <p className="muted">При задержке больше суток удерживается 10% залога. Через 72 часа просрочки владелец может завершить аренду с удержанием 30% залога.</p>}
      {returning && requiresCondition && !isAgreed(returnReport) && (
        <p className="message" role="status">
          Пока акт возврата не согласован, аренду нельзя завершить. 24 часа на подтверждение отсчитываются после согласования. Если не удаётся договориться, откройте спор.
        </p>
      )}

      {handing && !handoverExpired && <RentalSteps title="Передача автомобиля" steps={handoverSteps} />}
      {returning && <RentalSteps title="Возврат автомобиля" steps={returnSteps} />}

      {awaitingCarReturn && !owner && wait('Владелец ещё не подтвердил фактический возврат автомобиля.')}
      <div className="card-actions">
        {awaitingCarReturn && owner && action('Подтвердить, что автомобиль возвращён', ({ escrow }) => escrow.markCarReturned(rental.id))}
        {renter && status === 1 && action('Отменить бронь', ({ escrow }) => escrow.cancelBooking(rental.id), true)}
        {canClaimHandover && action(renter ? 'Вернуть деньги: передача просрочена' : 'Отменить аренду: передача просрочена', ({ escrow }) => escrow.claimHandoverTimeout(rental.id))}
        {owner && status === 1 && action('Отклонить бронь', ({ escrow }) => escrow.rejectBooking(rental.id), true)}
        {renter && status === 2 && action('Запросить возврат', ({ escrow }) => escrow.requestReturn(rental.id))}
        {canForceOverdue && action('Принудительно завершить просрочку', ({ escrow }) => escrow.forceOverdueReturn(rental.id), true)}
        {canOpenDispute && hasResolver && !arbiterInvolved && !disputing && (
          <button type="button" className="secondary" disabled={!canWrite} onClick={() => setDisputing(true)}>Открыть спор</button>
        )}
        {hasCard && <button type="button" onClick={() => onShowDispute(rental.id)}>Карточка спора</button>}
      </div>

      {requiresCondition && handoverReport && !isZeroAddress(handoverReport.submittedBy) && (
        <details>
          <summary>Составленные акты</summary>
          <ConditionView title="Акт передачи" report={handoverReport} rental={rental} />
          <ConditionView title="Акт возврата" report={returnReport} rental={rental} />
        </details>
      )}

      {canOpenDispute && disputing && (
        <OpenDisputeForm key={account} rental={rental} isOwner={owner} canWrite={canWrite} pending={pending} send={send} onError={onError} onClose={() => setDisputing(false)} />
      )}
      {status === 6 && hasCard && !dispute.resolved && !dispute.responded && <p className="muted">Ответ на спор до: {formatTime(dispute.responseDeadline)}</p>}
      {canRespond && <ResponseForm rentalId={rental.id} canWrite={canWrite} pending={pending} send={send} onError={onError} />}
    </article>
  )
}
