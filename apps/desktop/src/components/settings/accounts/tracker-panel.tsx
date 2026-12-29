import { Avatar, AvatarFallback } from "@repo/ui/components/avatar"
import { Button } from "@repo/ui/components/button"
import { Switch } from "@repo/ui/components/switch"
import { TabsContent } from "@repo/ui/components/tabs"
import { useMutation } from "@tanstack/react-query"
import { useId, useState } from "react"

import { LoadFailed } from "@/components/load-failed"
import { SignOutConfirm } from "@/components/settings/accounts/sign-out-confirm"
import { TrackerForm } from "@/components/settings/accounts/tracker-form"
import { Panel } from "@/components/settings/connection/panel"
import { PanelSkeleton } from "@/components/settings/connection/panel-skeleton"
import { useIssueAccounts } from "@/hooks/issues/use-issue-accounts"
import { usePreferences } from "@/lib/chat/preferences"
import type { KeyedTracker } from "@/lib/issues/connect"
import {
  offeredTracker,
  offerOf,
  setTrackerOffer,
  type TrackerOffer,
} from "@/lib/issues/offers"
import { disconnectTracker } from "@/lib/issues/queries"
import { trackerWords } from "@/lib/issues/trackers"
import { isSameSetting } from "@/lib/settings/merge"
import { useSettingsSync } from "@/lib/settings/sync"
import type { IssueAccount } from "@/models/issue"

interface Props {
  tracker: KeyedTracker
}

/** A tracker's account, or the key that connects it (FR-IS-1). */
export function TrackerPanel({ tracker }: Props) {
  const { accounts, isSettled, hasFailed, refetch } = useIssueAccounts()
  const { name, term } = trackerWords(tracker.id)
  const account = accounts.find((one) => one.tracker === tracker.id)
  const offer = usePreferences(({ trackers }) => trackers[tracker.id])
  const offered = offeredTracker({ [tracker.id]: offer }, tracker.id)
  const mine = account && offerOf(account)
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
          description={`Read, create and change your ${name} ${term}s on the Issues page, and link them to chats. Agents can use them too. The key is only sent to ${name}. One you type stays on this computer, and one in 1Password stays there.`}
          message={null}
          name={name}
          status={account ? "Connected" : "Not connected"}
          step={account?.login ?? "none"}
          title={account ? `${name} account` : `Connect ${name}`}
        >
          {account ? (
            <>
              <TrackerAccount account={account} />
              {mine ? (
                <OfferSwitch
                  isOn={isSameSetting(offered, mine)}
                  offer={mine}
                  tracker={tracker}
                />
              ) : null}
            </>
          ) : (
            <TrackerForm
              // Starts over when another computer offers something else.
              key={JSON.stringify(offered)}
              offer={offered}
              tracker={tracker}
            />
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
            ? account.reference
              ? "Stop using this key? It stays in 1Password."
              : `Forget this key? It keeps working until you delete it in ${name}.`
            : [account.host, account.reference?.reference]
                .filter(Boolean)
                .join(" · ")}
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

interface OfferProps {
  tracker: KeyedTracker
  offer: TrackerOffer
  isOn: boolean
}

/** Puts where the key is in the synced settings, never the key. */
function OfferSwitch({ tracker, offer, isOn }: OfferProps) {
  const id = useId()
  const isSyncing = useSettingsSync((state) => state.repository !== null)
  return (
    <div className="flex min-h-16 items-center gap-4 border-t border-border py-3">
      <div className="min-w-0 flex-1">
        <label className="text-sm leading-6 font-medium" htmlFor={id}>
          Offer it on my other computers
        </label>
        <p className="text-muted-foreground" id={`${id}-detail`}>
          {isSyncing || isOn
            ? `Your settings repository gets the 1Password reference${tracker.hasSite ? ", the site and your email" : ""}, never the key.`
            : "Turn on Settings sync first. It carries the 1Password reference, never the key."}
        </p>
      </div>
      <Switch
        aria-describedby={`${id}-detail`}
        checked={isOn}
        disabled={!isSyncing && !isOn}
        id={id}
        onCheckedChange={(next) =>
          setTrackerOffer(tracker.id, next ? offer : undefined)
        }
      />
    </div>
  )
}
