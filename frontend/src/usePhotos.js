import { useEffect, useRef, useState } from 'react'
import { MAX_PHOTOS, photoProblem } from './photoRules.js'
import { uploadPhoto } from './uploadApi.js'

export function usePhotos() {
  const [items, setItems] = useState([])
  const [warning, setWarning] = useState('')
  const latest = useRef(items)
  const counter = useRef(0)

  useEffect(() => { latest.current = items }, [items])
  useEffect(() => () => latest.current.forEach(item => URL.revokeObjectURL(item.preview)), [])

  const patch = (id, changes) => setItems(list => list.map(item => (item.id === id ? { ...item, ...changes } : item)))

  async function upload(id, file) {
    patch(id, { status: 'uploading', error: '' })
    try {
      patch(id, { status: 'done', url: await uploadPhoto(file) })
    } catch (error) {
      patch(id, { status: 'error', error: error.message })
    }
  }

  function add(fileList) {
    const files = Array.from(fileList)
    const problems = []
    const accepted = []
    for (const file of files) {
      const problem = photoProblem(file)
      if (problem) problems.push(`${file.name}: ${problem}`)
      else if (latest.current.length + accepted.length >= MAX_PHOTOS) problems.push(`${file.name}: не больше ${MAX_PHOTOS} фотографий.`)
      else accepted.push({ id: ++counter.current, file, name: file.name, preview: URL.createObjectURL(file), status: 'uploading', url: '', error: '', description: '' })
    }
    setWarning(problems.join(' '))
    latest.current = [...latest.current, ...accepted]
    setItems(latest.current)
    accepted.forEach(item => upload(item.id, item.file))
  }

  function remove(id) {
    const found = latest.current.find(item => item.id === id)
    if (found) URL.revokeObjectURL(found.preview)
    latest.current = latest.current.filter(item => item.id !== id)
    setItems(list => list.filter(item => item.id !== id))
    setWarning('')
  }

  function reset() {
    latest.current.forEach(item => URL.revokeObjectURL(item.preview))
    latest.current = []
    setItems([])
    setWarning('')
  }

  return {
    items,
    warning,
    add,
    remove,
    reset,
    retry: item => upload(item.id, item.file),
    describe: (id, description) => patch(id, { description }),
    ready: items.every(item => item.status === 'done'),
    urls: items.filter(item => item.status === 'done').map(item => item.url),
  }
}
