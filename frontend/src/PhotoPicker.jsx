import { useState } from 'react'
import { MAX_PHOTOS } from './photoRules.js'

const states = { uploading: 'Загружается…', done: 'Загружено', error: 'Ошибка' }

export default function PhotoPicker({ photos, disabled, label = 'Фотографии', withDescriptions = false }) {
  const [over, setOver] = useState(false)
  const full = photos.items.length >= MAX_PHOTOS
  const blocked = disabled || full

  return (
    <div className="photo-picker form-wide">
      <span className="field-title">{label}</span>
      <label
        className={`dropzone${over ? ' over' : ''}${blocked ? ' disabled' : ''}`}
        onDragOver={event => { event.preventDefault(); setOver(true) }}
        onDragLeave={() => setOver(false)}
        onDrop={event => {
          event.preventDefault()
          setOver(false)
          if (!blocked) photos.add(event.dataTransfer.files)
        }}
      >
        <input
          type="file" className="visually-hidden" multiple accept="image/jpeg,image/png,image/webp" disabled={blocked}
          onChange={event => { photos.add(event.target.files); event.target.value = '' }}
        />
        <span>{full ? `Добавлено ${MAX_PHOTOS} из ${MAX_PHOTOS}` : 'Выберите файлы или перетащите их сюда'}</span>
        <small>JPEG, PNG или WebP, до 5 МБ, не больше {MAX_PHOTOS} фотографий</small>
      </label>
      {photos.warning && <p className="message error" role="alert">{photos.warning}</p>}
      {photos.items.length > 0 && (
        <ul className="upload-list">
          {photos.items.map(item => (
            <li key={item.id}>
              <img src={item.preview} alt={item.name} />
              <span className={item.status === 'error' ? 'upload-state failed' : 'upload-state'} role="status">
                {item.error || states[item.status]}
              </span>
              {withDescriptions && (
                <input aria-label={`Описание: ${item.name}`} placeholder="Что на фото" maxLength={250} value={item.description}
                  disabled={disabled} onChange={event => photos.describe(item.id, event.target.value)} />
              )}
              {item.status === 'error' && <button type="button" className="secondary small" disabled={disabled} onClick={() => photos.retry(item)}>Повторить</button>}
              <button type="button" className="secondary small" disabled={disabled} onClick={() => photos.remove(item.id)}>Убрать</button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
