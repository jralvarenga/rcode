import { formatRelativeTime } from "@/lib/utils"

const DAY = 24 * 60 * 60_000

/** When an app last used rcode, in a few words. */
export function describeLastUse(lastUsedAt: number, now: Date): string {
  const time = formatRelativeTime(new Date(lastUsedAt), now)
  if (time === "now") return "Used just now"
  return /^\d+[mhdw]$/.test(time) ? `Used ${time} ago` : `Last used ${time}`
}

/** Whether a sign-in ends within three days, soon enough to say so. */
export function endsSoon(expiresAt: number, now: Date): boolean {
  return expiresAt - now.getTime() < 3 * DAY
}
