import { type UseMutationResult, useMutation } from "@tanstack/react-query"

import { openExternal } from "@/lib/external"
import type { AccountTask } from "@/models/accounts/connection"

/** Opens a sign-in's page, with its one-time code ready to paste. */
export function useOpenSignIn({
  url,
  code,
}: AccountTask): UseMutationResult<void, Error, void> {
  return useMutation({
    mutationFn: async () => {
      if (!url) return
      const copied = code
        ? await navigator.clipboard.writeText(code).then(
            () => true,
            () => false
          )
        : true
      await openExternal(url)
      if (!copied) {
        throw new Error("Couldn’t copy the code. Type it on the page instead.")
      }
    },
  })
}
