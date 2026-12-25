import { sameAddress, timeoutDeadline } from './drive.js'

export function rentalActions(rental, account, now) {
  const owner = sameAddress(rental.owner, account)
  const renter = sameAddress(rental.renter, account)
  const booked = rental.status === 1
  const waiting = rental.status === 7
  const active = rental.status === 2
  const returning = rental.status === 3
  const handoverExpired = rental.handoverDeadline > 0n && now >= rental.handoverDeadline
  const returnDeadline = timeoutDeadline(rental.returnRequestedAt)
  const returnExpired = returning && now >= returnDeadline
  const dispute = rental.dispute
  return {
    owner,
    renter,
    handoverExpired,
    returnDeadline,
    canClaimHandover: renter && (booked || waiting) && handoverExpired,
    canConfirmHandover: owner && booked && !handoverExpired,
    canConfirmReceipt: renter && waiting && !handoverExpired,
    canConfirmReturn: owner && returning && !returnExpired,
    canClaimTimeout: renter && returnExpired,
    canForceOverdue: owner && active && rental.expectedReturnAt > 0n && now >= rental.expectedReturnAt + 72n * 3600n,
    canOpenDispute: (owner || renter) && (booked || waiting || active || (returning && !returnExpired)),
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
  const legacy = !dispute.openedBy || /^0x0+$/i.test(dispute.openedBy)
  if (legacy) return data.isArbiter === true
  return (data.isArbiter === true && (dispute.responded || now >= dispute.responseDeadline)) ||
    (data.isBackupArbiter === true && now >= dispute.responseDeadline + data.reviewPeriod)
}
