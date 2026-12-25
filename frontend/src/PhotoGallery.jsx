import { CarPhoto } from './CarDetailsDialog'
import { photoUrl } from './carDetails'

export default function PhotoGallery({ items, empty = 'Фотографий нет.' }) {
  if (!items.length) return <p className="muted">{empty}</p>
  return (
    <ul className="gallery">
      {items.map((item, index) => {
        const uri = typeof item === 'string' ? item : item.uri
        const description = typeof item === 'string' ? '' : item.description
        const url = photoUrl(uri)
        return (
          <li key={index}>
            {url
              ? <a href={url} target="_blank" rel="noreferrer"><CarPhoto src={url} title={description || `Фото ${index + 1}`} /></a>
              : <span className="muted">{uri}</span>}
            {description && <span>{description}</span>}
          </li>
        )
      })}
    </ul>
  )
}
