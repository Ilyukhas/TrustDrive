import { sameAddress, timeoutDeadline } from './drive.js'

export const isAgreed = report => Boolean(report?.ownerConfirmed && report?.renterConfirmed)

export function rentalActions(rental, account, now) {
  const owner = sameAddress(rental.owner, account)
  const renter = sameAddress(rental.renter, account)
  const booked = rental.status === 1
  const waiting = rental.status === 7
  const active = rental.status === 2
  const returning = rental.status === 3
  const handoverExpired = rental.handoverDeadline > 0n && now >= rental.handoverDeadline
  const dispute = rental.dispute
  const needsReport = rental.requiresCondition === true
  const handoverReady = !needsReport || isAgreed(rental.handoverReport)
  const returnReady = !needsReport || isAgreed(rental.returnReport)
  const agreedAt = needsReport && returnReady ? rental.returnReport.confirmedAt : 0n
  const returnDeadline = timeoutDeadline(agreedAt > rental.returnRequestedAt ? agreedAt : rental.returnRequestedAt)
  const returnExpired = returning && now >= returnDeadline
  const party = owner || renter
  return {
    owner,
    renter,
    handoverExpired,
    returnDeadline,
    canClaimHandover: ((renter && (booked || waiting)) || (owner && waiting)) && handoverExpired,
    canConfirmHandover: owner && booked && !handoverExpired && handoverReady,
    canConfirmReceipt: renter && waiting && !handoverExpired && handoverReady,
    canConfirmReturn: owner && returning && !returnExpired && returnReady,
    canClaimTimeout: renter && returnExpired && returnReady,
    canForceOverdue: owner && active && rental.expectedReturnAt > 0n && now >= rental.expectedReturnAt + 72n * 3600n,
    canOpenDispute: party && (active || (returning && (!returnExpired || (needsReport && !returnReady)))),
    awaitingCarReturn: needsReport && rental.status === 4 && rental.expectedReturnAt > 0n && !rental.vehicleReturned,
    canRespond: (owner || renter) && rental.status === 6 && Boolean(dispute) &&
      !/^0x0+$/i.test(dispute.openedBy) && !sameAddress(dispute.openedBy, account) &&
      !dispute.responded && !dispute.resolved && now < dispute.responseDeadline,
    overdue: active && rental.expectedReturnAt > 0n && now > rental.expectedReturnAt,
    lateReturn: rental.returnRequestedAt > 0n && rental.expectedReturnAt > 0n && rental.returnRequestedAt > rental.expectedReturnAt,
  }
}

export function canDecideDispute(rental, account, data, now) {
  const dispute = rental.dispute
  if (!dispute || dispute.resolved || sameAddress(rental.owner, account) || sameAddress(rental.renter, account)) return false
  return (data.isArbiter === true && (dispute.responded || now >= dispute.responseDeadline)) ||
    (data.isBackupArbiter === true && now >= dispute.responseDeadline + data.reviewPeriod)
}
