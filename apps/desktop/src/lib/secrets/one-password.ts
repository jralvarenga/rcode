import { create } from "zustand"
import { createJSONStorage, persist } from "zustand/middleware"

import { sharedStorage } from "@/lib/host/shared-storage"

/** A shorthand, a sign-in address or an ID, as `op --account` takes it. */
const ACCOUNT = /^[A-Za-z0-9][A-Za-z0-9._@-]{0,252}$/

const NAME = "[A-Za-z0-9._-](?:[A-Za-z0-9 ._-]*[A-Za-z0-9._-])?"
/** `op://vault/item/field`, as Rust checks it again before reading one. */
const REFERENCE = new RegExp(
  String.raw`^op://${NAME}(?:/${NAME}){2,3}(?:\?[a-z-]+=[A-Za-z0-9_-]+)?$`
)

type OnePasswordStore = {
  /** The account references are read with, or `null` when none is set. */
  account: string | null
}

/**
 * The 1Password account, which stays on this computer: another one can have
 * other accounts signed in to its `op`, so it isn't synced.
 */
export const useOnePassword = create<OnePasswordStore>()(
  persist((): OnePasswordStore => ({ account: null }), {
    name: "rcode-1password",
    // The engine reads references too, for a task another computer handed it.
    storage: createJSONStorage(() => sharedStorage),
  })
)

/** The account set on this computer, if any. */
export function onePasswordAccount(): string | undefined {
  return useOnePassword.getState().account ?? undefined
}

/** Sets the account, or clears it with an empty one. */
export function setOnePasswordAccount(account: string): void {
  const trimmed = account.trim()
  if (trimmed && !isOnePasswordAccount(trimmed)) {
    throw new Error(
      "Use the account’s shorthand, sign-in address or ID, without spaces."
    )
  }
  useOnePassword.setState({ account: trimmed || null })
}

/** Whether `op --account` can be given it. */
export function isOnePasswordAccount(account: string): boolean {
  return ACCOUNT.test(account)
}

/** Whether a reference is written the way 1Password's are. */
export function isOnePasswordReference(reference: string): boolean {
  return reference.length <= 1024 && REFERENCE.test(reference)
}
