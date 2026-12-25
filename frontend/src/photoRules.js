export const MAX_PHOTOS = 5
export const MAX_PHOTO_BYTES = 5 * 1024 * 1024
export const PHOTO_TYPES = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' }

export function photoProblem(file) {
  if (!PHOTO_TYPES[file.type]) return 'Поддерживаются только JPEG, PNG и WebP.'
  if (file.size === 0) return 'Файл пустой.'
  if (file.size > MAX_PHOTO_BYTES) return 'Фотография больше 5 МБ.'
  return ''
}
