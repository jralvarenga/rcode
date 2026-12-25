import { toast } from "@repo/ui/components/toast"

/** Past this a message is read as details under a title, not as the title. */
const TITLE_LENGTH = 90
const SHORTEST_MS = 8000
const LONGEST_MS = 20_000
const MS_PER_CHARACTER = 50

interface Options {
  /** Keeps one toast for a problem whose words change, and lets it be closed. */
  id?: string
  /** Stays until it's dismissed, for a problem that is still going on. */
  isOngoing?: boolean
  action?: { label: string; onAction: () => void }
}

/** Tauri rejects with plain text, and the rest of the app with errors. */
export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/**
 * Says what went wrong in a toast, the only place errors are written. The same
 * problem reported twice stays one toast.
 */
export function showError(
  error: unknown,
  title?: string,
  { id, isOngoing = false, action }: Options = {}
): void {
  const message = errorMessage(error).trim()
  const isLong = message.length > TITLE_LENGTH || message.includes("\n")
  const heading = title ?? (isLong || !message ? "Something went wrong" : "")
  toast.error(heading || message, {
    id: id ?? `error:${message}`,
    description: heading && message !== heading ? message : undefined,
    duration: isOngoing
      ? Number.POSITIVE_INFINITY
      : Math.min(SHORTEST_MS + message.length * MS_PER_CHARACTER, LONGEST_MS),
    action,
  })
}

/** Warns about something that goes on until it's fixed, with a way to fix it. */
export function showWarning(
  title: string,
  description: string,
  { id, action }: Required<Pick<Options, "id" | "action">>
): void {
  toast.warning(title, { id, description, duration: LONGEST_MS, action })
}

/** Takes back an error that is over, by the id it was shown with. */
export function clearError(id: string): void {
  toast.dismiss(id)
}
