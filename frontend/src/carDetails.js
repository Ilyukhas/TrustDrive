export function photoUrl(value) {
  try {
    const url = new URL(value)
    if (url.protocol === 'https:' || url.protocol === 'http:') return url.href
  } catch {
    return ''
  }
  return ''
}

export function parseCarDetails(fields) {
  const details = {
    brand: fields.get('brand').trim(),
    year: Number(fields.get('year')),
    plate: fields.get('plate').trim().toUpperCase(),
    city: fields.get('city').trim(),
    transmission: fields.get('transmission').trim(),
    fuel: fields.get('fuel').trim(),
    seats: Number(fields.get('seats')),
    description: fields.get('description').trim(),
    photos: fields.get('photos').split(/\r?\n/).map(value => value.trim()).filter(Boolean),
  }
  if (!Number.isInteger(details.year) || details.year < 1900 || details.year > new Date().getFullYear() + 1) {
    throw new Error('Проверьте год выпуска.')
  }
  if (!Number.isInteger(details.seats) || details.seats < 1 || details.seats > 9) {
    throw new Error('Количество мест должно быть от 1 до 9.')
  }
  const limits = { brand: 80, plate: 40, city: 120, transmission: 40, fuel: 40 }
  for (const [field, limit] of Object.entries(limits)) {
    if (!details[field] || new TextEncoder().encode(details[field]).length > limit) {
      throw new Error('Заполните характеристики автомобиля. Слишком длинные значения не допускаются.')
    }
  }
  if (new TextEncoder().encode(details.description).length > 4000) {
    throw new Error('Сократите описание автомобиля.')
  }
  if (details.photos.length > 5) throw new Error('Можно добавить не больше пяти фотографий.')
  if (details.photos.some(url => !photoUrl(url) || new TextEncoder().encode(url).length > 1000)) {
    throw new Error('Каждая фотография должна быть ссылкой http:// или https://, по одной на строке.')
  }
  return details
}
