export const statuses = ['', 'Забронировано', 'Активно', 'Ожидает возврата', 'Завершено', 'Отменено', 'Спор', 'Ожидает подтверждения получения']

export const formatTime = value => (value && value > 0n ? new Date(Number(value) * 1000).toLocaleString('ru-RU') : '—')
export const isZeroAddress = value => !value || /^0x0+$/i.test(value)
