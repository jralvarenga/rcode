import { LoadFailed } from "@/components/load-failed"
import type { useImportableSessions } from "@/hooks/session-import/use-importable-sessions"
import { agentNames } from "@/lib/chat/options"

interface Props {
  providers: ReturnType<typeof useImportableSessions>["providers"]
}

const stateTexts = {
  signedOut: "Sign in under Providers to see its chats.",
  unsupported: "This version of its CLI can’t list its chats. Update it.",
} as const

/** Why some conversations aren't in the list. */
export function ProviderNotes({ providers }: Props) {
  const missing = providers.reduce(
    (total, { found }) => total + (found?.missing ?? 0),
    0
  )
  return (
    <div className="flex flex-col gap-2 text-muted-foreground empty:hidden">
      {providers.map(({ id, found, isError, refetch }) => {
        const name = agentNames[id]
        if (isError) {
          return (
            <LoadFailed
              key={id}
              refetch={refetch}
              title={`Couldn’t read ${name}’s conversations`}
            >
              {name}’s chats aren’t available right now.
            </LoadFailed>
          )
        }
        const state = found?.state
        if (state !== "signedOut" && state !== "unsupported") return null
        return (
          <p key={id}>
            {name}: {stateTexts[state]}
          </p>
        )
      })}
      {missing > 0 && (
        <p>
          {missing === 1
            ? "1 chat isn’t listed, because the folder it worked in is gone."
            : `${missing} chats aren’t listed, because the folders they worked in are gone.`}
        </p>
      )}
    </div>
  )
}
