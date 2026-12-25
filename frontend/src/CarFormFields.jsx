export default function CarFormFields({ disabled }) {
  return (
    <>
      <label>Марка<input name="brand" required maxLength={40} placeholder="Toyota" disabled={disabled} /></label>
      <label>Модель<input name="model" required maxLength={60} placeholder="Camry" disabled={disabled} /></label>
      <label>Год выпуска<input name="year" type="number" min="1900" max={new Date().getFullYear() + 1} required placeholder="2020" disabled={disabled} /></label>
      <label>Номер автомобиля<input name="plate" required maxLength={20} placeholder="А123АА38" disabled={disabled} /></label>
      <label>Город<input name="city" required maxLength={60} placeholder="Иркутск" disabled={disabled} /></label>
      <label>Коробка передач
        <select name="transmission" required defaultValue="" disabled={disabled}>
          <option value="" disabled>Выберите коробку</option>
          <option>Автомат</option><option>Механика</option><option>Вариатор</option><option>Робот</option>
        </select>
      </label>
      <label>Топливо
        <select name="fuel" required defaultValue="" disabled={disabled}>
          <option value="" disabled>Выберите топливо</option>
          <option>Бензин</option><option>Дизель</option><option>Гибрид</option><option>Электро</option>
        </select>
      </label>
      <label>Количество мест<input name="seats" type="number" min="1" max="9" defaultValue="5" required disabled={disabled} /></label>
      <label>Цена за день, ETH<input name="price" inputMode="decimal" required placeholder="0.01" disabled={disabled} /></label>
      <label>Залог, ETH<input name="deposit" inputMode="decimal" required placeholder="0.1" disabled={disabled} /></label>
      <label className="form-wide">Описание и условия
        <textarea name="description" rows="4" maxLength={2000} placeholder="Состояние автомобиля, место передачи и условия аренды" disabled={disabled} />
      </label>
      <label className="form-wide">Ссылки на фотографии
        <textarea name="photos" rows="3" placeholder="https://example.com/car.jpg" aria-describedby="photo-help" disabled={disabled} />
        <span id="photo-help" className="muted">До пяти прямых ссылок на изображения, по одной на строке.</span>
      </label>
    </>
  )
}
