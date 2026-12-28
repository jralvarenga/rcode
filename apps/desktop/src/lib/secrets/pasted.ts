import { create } from "zustand"

import { saveSecrets } from "@/lib/orchestration/secrets"
import { secretReference, uniqueName } from "@/lib/secrets/detect"

/**
 * A key that is held out of a message until it's sent. Either its value, or a
 * 1Password reference Rust reads on send.
 */
export type PastedSecret = {
  id: string
  name: string
  value?: string
  reference?: string
  /** The 1Password account it's read with. */
  account?: string
  /** The line it came from, to paste as it was after all. */
  line?: string
}

type State = { byDraft: Record<string, PastedSecret[]> }

/**
 * The keys of each draft, by its chat id. It lives in memory only, never in
 * the chat store, a saved draft or `localStorage`, so a value can't reach
 * the history: a restart drops what wasn't sent.
 */
export const usePastedSecrets = create<State>(() => ({ byDraft: {} }))

const none: PastedSecret[] = []

/** The keys a draft holds. */
export function pastedSecrets(draftId: string): PastedSecret[] {
  return usePastedSecrets.getState().byDraft[draftId] ?? none
}

/** The keys a draft holds, as a hook. */
export function useDraftSecrets(draftId: string | undefined): PastedSecret[] {
  return usePastedSecrets((state) =>
    draftId ? (state.byDraft[draftId] ?? none) : none
  )
}

function put(draftId: string, secrets: PastedSecret[]): void {
  usePastedSecrets.setState((state) => {
    const byDraft = { ...state.byDraft }
    if (secrets.length) byDraft[draftId] = secrets
    else delete byDraft[draftId]
    return { byDraft }
  })
}

/** Holds keys out of a draft, each under a name of its own. */
export function addPastedSecrets(
  draftId: string,
  added: Omit<PastedSecret, "id">[]
): void {
  const current = pastedSecrets(draftId)
  const taken = new Set(current.map(({ name }) => name))
  const next = [...current]
  for (const secret of added) {
    const name = uniqueName(secret.name, taken)
    taken.add(name)
    next.push({ ...secret, id: crypto.randomUUID(), name })
  }
  put(draftId, next)
}

/** Gives a key another name, already checked with `nameProblem`. */
export function renamePastedSecret(
  draftId: string,
  id: string,
  name: string
): void {
  put(
    draftId,
    pastedSecrets(draftId).map((secret) =>
      secret.id === id ? { ...secret, name } : secret
    )
  )
}

/** Lets go of a key, without saving it. */
export function removePastedSecret(draftId: string, id: string): void {
  put(
    draftId,
    pastedSecrets(draftId).filter((secret) => secret.id !== id)
  )
}

/** Lets go of every key a draft holds, as when its editor closes. */
export function clearPastedSecrets(draftId: string): void {
  put(draftId, [])
}

/**
 * Saves a draft's keys to files and returns the text with a reference to
 * each, which says where it is and never what it is. Nothing changes when
 * saving fails, so the person can send again.
 */
export async function sendPastedSecrets(
  draftId: string,
  text: string
): Promise<string> {
  const secrets = pastedSecrets(draftId)
  if (!secrets.length) return text
  const kept = await saveSecrets(
    draftId,
    Object.fromEntries(
      secrets.map(({ name, value, reference, account }) => [
        name,
        reference ? { reference, account } : (value ?? ""),
      ])
    )
  )
  const references = secrets.flatMap(({ name }) => {
    const file = kept[name]
    return file ? [secretReference(name, file)] : []
  })
  // Only what was sent is let go, so a key added meanwhile stays.
  const sent = new Set(secrets.map(({ id }) => id))
  put(
    draftId,
    pastedSecrets(draftId).filter(({ id }) => !sent.has(id))
  )
  return [text.trimEnd(), ...references].filter(Boolean).join("\n")
}
