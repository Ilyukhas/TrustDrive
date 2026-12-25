const base = import.meta.env?.VITE_UPLOAD_URL || 'http://127.0.0.1:8787'

export async function uploadPhoto(file) {
  let response
  try {
    response = await fetch(`${base}/uploads`, { method: 'POST', headers: { 'Content-Type': file.type }, body: file })
  } catch {
    throw new Error('Сервер фотографий недоступен.')
  }
  const data = await response.json().catch(() => ({}))
  if (!response.ok || !data.url) throw new Error(data.error || 'Не удалось загрузить фотографию.')
  return data.url
}
