const timeFormat = new Intl.DateTimeFormat("en", {
  hour: "numeric",
  minute: "2-digit",
})
const dayFormat = new Intl.DateTimeFormat("en", {
  month: "short",
  day: "numeric",
})
const yearFormat = new Intl.DateTimeFormat("en", {
  month: "short",
  day: "numeric",
  year: "numeric",
})
const fullFormat = new Intl.DateTimeFormat("en", {
  dateStyle: "full",
  timeStyle: "short",
})

/** When a message was sent: only the time today, and the day before it else. */
export function formatMessageTime(at: number, now = Date.now()): string {
  const date = new Date(at)
  const today = new Date(now)
  const time = timeFormat.format(date)
  if (date.toDateString() === today.toDateString()) return time
  const isThisYear = date.getFullYear() === today.getFullYear()
  return `${(isThisYear ? dayFormat : yearFormat).format(date)}, ${time}`
}

/** The whole date, for a tooltip. */
export function formatFullTime(at: number): string {
  return fullFormat.format(at)
}
