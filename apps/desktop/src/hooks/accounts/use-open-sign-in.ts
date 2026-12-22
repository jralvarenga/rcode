import { type UseMutationResult, useMutation } from "@tanstack/react-query"

import { openExternal } from "@/lib/external"
import type { AccountTask } from "@/models/accounts/connection"

/** Copies text, and returns whether that worked. */
async function copy(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    return false
  }
}

/** Opens a sign-in's page, with its one-time code ready to paste. */
export function useOpenSignIn({
  url,
  code,
}: AccountTask): UseMutationResult<void, Error, void> {
  return useMutation({
    mutationFn: async () => {
      if (!url) return
      const copied = code ? await copy(code) : true
      await openExternal(url)
      if (!copied) {
        throw new Error("Couldn’t copy the code. Type it on the page instead.")
      }
    },
  })
}
