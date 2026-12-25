import { emptyFilters } from './catalog'

export default function CatalogFilters({ filters, onChange, cars, count }) {
  const set = name => event => onChange({ ...filters, [name]: event.target.type === 'checkbox' ? event.target.checked : event.target.value })
  const unique = key => [...new Set(cars.map(car => car[key]).filter(Boolean))].sort((a, b) => String(a).localeCompare(String(b), 'ru', { numeric: true }))
  const range = (title, from, to, mode = 'decimal') => (
    <fieldset className="range">
      <legend>{title}</legend>
      <input aria-label={`${title}: от`} placeholder="от" inputMode={mode} value={filters[from]} onChange={set(from)} />
      <input aria-label={`${title}: до`} placeholder="до" inputMode={mode} value={filters[to]} onChange={set(to)} />
    </fieldset>
  )
  const select = (title, name, options, any = 'Любое') => (
    <label>{title}
      <select value={filters[name]} onChange={set(name)}>
        <option value="">{any}</option>
        {options.map(option => <option key={option} value={option}>{option}</option>)}
      </select>
    </label>
  )

  return (
    <div className="filters">
      <label className="filters-search">Марка и модель
        <input type="search" placeholder="Toyota Camry" value={filters.query} onChange={set('query')} />
      </label>
      {select('Город', 'city', unique('city'), 'Любой')}
      {range('Год выпуска', 'yearFrom', 'yearTo', 'numeric')}
      {range('Цена за день, ETH', 'priceFrom', 'priceTo')}
      {range('Залог, ETH', 'depositFrom', 'depositTo')}
      {select('Коробка передач', 'transmission', unique('transmission'), 'Любая')}
      {select('Топливо', 'fuel', unique('fuel'))}
      {select('Количество мест', 'seats', unique('seats'))}
      <label>Сортировка
        <select value={filters.sort} onChange={set('sort')}>
          <option value="">По порядку публикации</option>
          <option value="price-asc">Сначала дешевле</option>
          <option value="price-desc">Сначала дороже</option>
          <option value="year-desc">Сначала новее</option>
          <option value="year-asc">Сначала старше</option>
        </select>
      </label>
      <label className="check"><input type="checkbox" checked={filters.freeOnly} onChange={set('freeOnly')} />Только свободные</label>
      <div className="filters-footer">
        <strong role="status">Найдено машин: {count}</strong>
        <button type="button" className="secondary small" onClick={() => onChange(emptyFilters)}>Сбросить фильтры</button>
      </div>
    </div>
  )
}
