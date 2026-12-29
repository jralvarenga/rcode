import { Avatar, AvatarFallback } from "@repo/ui/components/avatar"
import { Button } from "@repo/ui/components/button"
import { TabsContent } from "@repo/ui/components/tabs"
import { useMutation } from "@tanstack/react-query"
import { useState } from "react"

import { LoadFailed } from "@/components/load-failed"
import { SignOutConfirm } from "@/components/settings/accounts/sign-out-confirm"
import { TrackerForm } from "@/components/settings/accounts/tracker-form"
import { Panel } from "@/components/settings/connection/panel"
import { PanelSkeleton } from "@/components/settings/connection/panel-skeleton"
import { useIssueAccounts } from "@/hooks/issues/use-issue-accounts"
import type { KeyedTracker } from "@/lib/issues/connect"
import { disconnectTracker } from "@/lib/issues/queries"
import { trackerWords } from "@/lib/issues/trackers"
import type { IssueAccount } from "@/models/issue"

interface Props {
  tracker: KeyedTracker
}

/** A tracker's account, or the key that connects it (FR-IS-1). */
export function TrackerPanel({ tracker }: Props) {
  const { accounts, isSettled, hasFailed, refetch } = useIssueAccounts()
  const { name, term } = trackerWords(tracker.id)
  const account = accounts.find((one) => one.tracker === tracker.id)
  return (
    <TabsContent value={tracker.id}>
      {hasFailed ? (
        <section aria-label={name}>
          <LoadFailed refetch={refetch} title={`Couldn’t check ${name}`}>
            {name} isn’t available right now.
          </LoadFailed>
        </section>
      ) : !isSettled ? (
        <PanelSkeleton name={name} />
      ) : (
        <Panel
          description={`Read, create and change your ${name} ${term}s on the Issues page, and link them to chats. Agents can use them too. The key stays on this computer and is only sent to ${name}.`}
          message={null}
          name={name}
          status={account ? "Connected" : "Not connected"}
          step={account?.login ?? "none"}
          title={account ? `${name} account` : `Connect ${name}`}
        >
          {account ? (
            <TrackerAccount account={account} />
          ) : (
            <TrackerForm tracker={tracker} />
          )}
        </Panel>
      )}
    </TabsContent>
  )
}

function TrackerAccount({ account }: { account: IssueAccount }) {
  const [isConfirming, setConfirming] = useState(false)
  const { name } = trackerWords(account.tracker)
  const signOut = useMutation({
    mutationFn: () => disconnectTracker(account),
    onError: () => setConfirming(false),
    meta: { errorTitle: `Couldn’t disconnect ${name}` },
  })
  return (
    <div className="flex min-h-16 items-center gap-4 py-3">
      <Avatar size="lg">
        <AvatarFallback>{account.login.charAt(0).toUpperCase()}</AvatarFallback>
      </Avatar>
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm leading-6 font-medium">
          {account.login}
        </p>
        <p className="truncate text-muted-foreground">
          {isConfirming
            ? `Forget this key? It keeps working until you delete it in ${name}.`
            : account.host}
        </p>
      </div>
      {isConfirming ? (
        <SignOutConfirm
          isDisabled={signOut.isPending}
          isPending={signOut.isPending}
          onCancel={() => setConfirming(false)}
          onConfirm={() => signOut.mutate()}
        />
      ) : (
        <Button onClick={() => setConfirming(true)} size="sm" variant="ghost">
          Sign out
        </Button>
      )}
    </div>
  )
}
