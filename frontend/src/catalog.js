import { parseEther } from 'ethers'

export const emptyFilters = {
  query: '', city: '', yearFrom: '', yearTo: '', priceFrom: '', priceTo: '', depositFrom: '', depositTo: '',
  transmission: '', fuel: '', seats: '', freeOnly: false, sort: '',
}

const normalize = value => String(value || '').toLowerCase().replaceAll('ё', 'е').trim()

function eth(value) {
  try {
    const text = value.trim().replace(',', '.')
    return text ? parseEther(text) : null
  } catch {
    return null
  }
}

function year(value) {
  return /^\d{4}$/.test(value.trim()) ? Number(value) : null
}

const within = (value, from, to) => (from === null || value >= from) && (to === null || value <= to)
const compare = (a, b) => (a < b ? -1 : a > b ? 1 : 0)

export function filterCars(cars, filters) {
  const words = normalize(filters.query).split(/\s+/).filter(Boolean)
  const years = [year(filters.yearFrom), year(filters.yearTo)]
  const prices = [eth(filters.priceFrom), eth(filters.priceTo)]
  const deposits = [eth(filters.depositFrom), eth(filters.depositTo)]

  const found = cars.filter(car => {
    const name = normalize(`${car.brand} ${car.model}`)
    return words.every(word => name.includes(word)) &&
      (!filters.city || normalize(car.city) === normalize(filters.city)) &&
      (years.every(value => value === null) || (car.year > 0 && within(car.year, ...years))) &&
      within(car.price, ...prices) &&
      within(car.deposit, ...deposits) &&
      (!filters.transmission || car.transmission === filters.transmission) &&
      (!filters.fuel || car.fuel === filters.fuel) &&
      (!filters.seats || car.seats === Number(filters.seats)) &&
      (!filters.freeOnly || !car.busy)
  })

  const [field, direction] = filters.sort.split('-')
  if (!field) return found
  return found.sort((a, b) => compare(a[field], b[field]) * (direction === 'desc' ? -1 : 1))
}
