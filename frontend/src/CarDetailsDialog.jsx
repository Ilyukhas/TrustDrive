import { useEffect, useRef, useState } from 'react'
import { formatEther } from 'ethers'

export function CarPhoto({ src, title }) {
  const [failed, setFailed] = useState(false)
  if (!src || failed) return <div className="car-photo car-photo-empty">Фото пока нет</div>
  return <img className="car-photo" src={src} alt={title} loading="lazy" referrerPolicy="no-referrer" onError={() => setFailed(true)} />
}

export default function CarDetailsDialog({ car, onClose }) {
  const dialog = useRef(null)
  const [photo, setPhoto] = useState(car.photos[0] || '')
  const title = [car.brand, car.model].filter(Boolean).join(' ')

  useEffect(() => {
    const element = dialog.current
    element.showModal()
    return () => element.close()
  }, [])

  return (
    <dialog
      ref={dialog}
      className="car-dialog"
      aria-labelledby="car-details-title"
      onCancel={onClose}
      onClick={event => { if (event.target === event.currentTarget) onClose() }}
    >
      <div className="car-dialog-content">
        <div className="car-dialog-heading">
          <h2 id="car-details-title">{title}</h2>
          <button type="button" className="secondary" onClick={onClose}>Закрыть</button>
        </div>
        <CarPhoto key={photo} src={photo} title={title} />
        {car.photos.length > 1 && (
          <div className="photo-list" aria-label="Фотографии автомобиля">
            {car.photos.map((url, index) => (
              <button type="button" key={index} aria-label={'Фото ' + (index + 1)} aria-pressed={photo === url} onClick={() => setPhoto(url)}>
                <CarPhoto src={url} title={'Фото ' + (index + 1)} />
              </button>
            ))}
          </div>
        )}
        <p className="car-availability">{car.busy ? 'Автомобиль занят' : 'Доступен для аренды'}</p>
        <dl className="car-specs">
          <div><dt>Год выпуска</dt><dd>{car.year || 'Не указано'}</dd></div>
          <div><dt>Номер автомобиля</dt><dd>{car.plate || 'Не указано'}</dd></div>
          <div><dt>Город</dt><dd>{car.city || 'Не указано'}</dd></div>
          <div><dt>Коробка передач</dt><dd>{car.transmission || 'Не указано'}</dd></div>
          <div><dt>Топливо</dt><dd>{car.fuel || 'Не указано'}</dd></div>
          <div><dt>Количество мест</dt><dd>{car.seats || 'Не указано'}</dd></div>
          <div><dt>Цена за день</dt><dd>{formatEther(car.price)} ETH</dd></div>
          <div><dt>Залог</dt><dd>{formatEther(car.deposit)} ETH</dd></div>
        </dl>
        <h3>Описание и условия</h3>
        <p className="car-description">{car.description || 'Описание пока не добавлено.'}</p>
        <p className="car-owner">Владелец: {car.owner}</p>
      </div>
    </dialog>
  )
}
