export function parseCondition(fields, minimumMileage = 0n) {
  const mileage = String(fields.get('mileage') || '').trim()
  const fuel = String(fields.get('fuel') || '').trim()
  const damages = String(fields.get('damages') || '').trim()
  if (!/^\d{1,15}$/.test(mileage)) throw new Error('Укажите пробег целым числом километров.')
  if (BigInt(mileage) < minimumMileage) throw new Error(`Пробег не может быть меньше, чем при передаче: ${minimumMileage} км.`)
  if (!/^\d{1,3}$/.test(fuel) || Number(fuel) > 100) throw new Error('Уровень топлива должен быть от 0 до 100.')
  if (new TextEncoder().encode(damages).length > 4000) throw new Error('Описание повреждений слишком длинное.')
  return { mileage: BigInt(mileage), fuel: Number(fuel), damages }
}

export function toEvidence(items) {
  return items.map(item => {
    const description = item.description.trim()
    if (new TextEncoder().encode(description).length > 500) throw new Error('Сократите описание доказательства.')
    return { uri: item.url, description }
  })
}
