import { parseEther } from 'ethers'

const text = (fields, name) => String(fields.get(name) || '').trim()
const size = value => new TextEncoder().encode(value).length

function description(value, message) {
  if (!value) throw new Error(message)
  if (size(value) > 4000) throw new Error('Текст слишком длинный. Сократите его.')
  return value
}

function evidence(value) {
  if (size(value) > 1000) throw new Error('Ссылка на доказательства слишком длинная.')
  return value
}

function amount(value, maximum, label) {
  let result
  try {
    result = value ? parseEther(value.replace(',', '.')) : 0n
  } catch {
    throw new Error('Укажите сумму в ETH числом, например 0,01.')
  }
  if (result < 0n || result > maximum) throw new Error(label)
  return result
}

export function parseClaim(fields, rental) {
  return {
    description: description(text(fields, 'description'), 'Опишите причину спора.'),
    evidenceURI: evidence(text(fields, 'evidenceURI')),
    requestedRefund: amount(text(fields, 'requestedRefund'), rental.payment, 'Возврат должен быть от нуля до суммы оплаты аренды.'),
    requestedCompensation: amount(text(fields, 'requestedCompensation'), rental.deposit, 'Компенсация должна быть от нуля до суммы залога.'),
  }
}

export function parseResponse(fields) {
  return {
    response: description(text(fields, 'response'), 'Напишите ответ на спор.'),
    evidenceURI: evidence(text(fields, 'responseEvidenceURI')),
  }
}

export function parseAmounts(refund, compensation, rental) {
  return {
    paymentRefund: amount(refund.trim(), rental.payment, 'Возврат должен быть от нуля до суммы оплаты аренды.'),
    ownerCompensation: amount(compensation.trim(), rental.deposit, 'Компенсация должна быть от нуля до суммы залога.'),
  }
}

export function parseDecision(fields, rental) {
  return {
    paymentRefund: amount(text(fields, 'paymentRefund'), rental.payment, 'Возврат должен быть от нуля до суммы оплаты аренды.'),
    ownerCompensation: amount(text(fields, 'ownerCompensation'), rental.deposit, 'Компенсация должна быть от нуля до суммы залога.'),
    decision: description(text(fields, 'decision'), 'Укажите обоснование решения.'),
  }
}
