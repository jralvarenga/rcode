import { Button } from "@repo/ui/components/button"
import { Input } from "@repo/ui/components/input"
import { Spinner } from "@repo/ui/components/spinner"
import { useMutation } from "@tanstack/react-query"
import { ArrowUpRight } from "lucide-react"
import { useState } from "react"

import { KeyInput } from "@/components/secrets/key-input"
import { FormField } from "@/components/settings/mcp/form-field"
import { openLink } from "@/lib/external"
import type { KeyedTracker } from "@/lib/issues/connect"
import { setTrackerOffer, type TrackerOffer } from "@/lib/issues/offers"
import { connectTracker } from "@/lib/issues/queries"
import { trackerName } from "@/lib/issues/trackers"
import {
  isOnePasswordReference,
  useOnePassword,
} from "@/lib/secrets/one-password"

interface Props {
  tracker: KeyedTracker
  /** What another computer of the person's offers to fill it in with. */
  offer: TrackerOffer | undefined
}

/**
 * Takes a tracker's key, or where 1Password keeps it. It's checked there before
 * it's kept, also one another computer offers, which only fills this in.
 */
export function TrackerForm({ tracker, offer }: Props) {
  const { id, keyName, placeholder, keyUrl, hint, hasSite } = tracker
  const name = trackerName(id)
  const accounts = useOnePassword((state) => state.accounts)
  const [site, setSite] = useState(offer?.site ?? "")
  const [email, setEmail] = useState(offer?.email ?? "")
  // Until the person chooses, the offered one with the only account there is.
  // With several, another one could have a different key at the same place.
  const [chosen, setChosen] = useState<{
    account: string | null
    key: string
  }>()
  const only = accounts.length === 1 ? accounts[0] : undefined
  const { account, key } = chosen ?? {
    account: (offer && only?.id) ?? null,
    key: offer && only ? offer.reference : "",
  }
  const typed = key.trim()
  const connect = useMutation({
    mutationFn: () =>
      connectTracker(id, {
        ...(account
          ? { reference: { account, reference: typed } }
          : { token: typed }),
        ...(hasSite ? { site: site.trim(), email: email.trim() } : {}),
      }),
    onSuccess: () => setChosen(undefined),
    meta: { errorTitle: `Couldn’t connect ${name}` },
  })
  const isReady =
    (account ? isOnePasswordReference(typed) : Boolean(typed)) &&
    (!hasSite || Boolean(site.trim() && email.trim())) &&
    !connect.isPending

  return (
    <form
      className="flex max-w-md flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault()
        if (isReady) connect.mutate()
      }}
    >
      {offer ? (
        <p className="text-sm text-muted-foreground">
          {account
            ? "Filled in from your other computers. Check it, then connect."
            : accounts.length
              ? "Your other computers read this key from 1Password. Choose its account beside the key."
              : "Your other computers read this key from 1Password. Turn on 1Password here in Accounts to use it too."}
        </p>
      ) : null}
      {hasSite ? (
        <>
          <FormField label="Site">
            {(ids) => (
              <Input
                {...ids}
                autoCapitalize="off"
                autoComplete="off"
                disabled={connect.isPending}
                onChange={(event) => setSite(event.target.value)}
                placeholder="your-team.atlassian.net"
                spellCheck={false}
                value={site}
              />
            )}
          </FormField>
          <FormField label="Email">
            {(ids) => (
              <Input
                {...ids}
                autoCapitalize="off"
                autoComplete="off"
                disabled={connect.isPending}
                onChange={(event) => setEmail(event.target.value)}
                placeholder="The one you sign in to Jira with"
                spellCheck={false}
                type="email"
                value={email}
              />
            )}
          </FormField>
        </>
      ) : null}
      <FormField detail={hint} label={keyName}>
        {({ id: inputId, "aria-describedby": describedBy }) => (
          <KeyInput
            account={account}
            describedBy={describedBy}
            id={inputId}
            isDisabled={connect.isPending}
            label={keyName}
            onAccountChange={(next) =>
              setChosen({
                account: next,
                // Another account keeps what was written as a reference.
                key: next ? (account && key) || (offer?.reference ?? "") : "",
              })
            }
            onChange={(next) => setChosen({ account, key: next })}
            placeholder={placeholder}
            value={key}
          />
        )}
      </FormField>
      <div className="flex items-center gap-2">
        <Button disabled={!isReady} size="sm" type="submit">
          {connect.isPending ? <Spinner /> : null}
          {connect.isPending ? "Checking…" : `Connect ${name}`}
        </Button>
        <Button
          onClick={() => openLink(keyUrl)}
          size="sm"
          type="button"
          variant="ghost"
        >
          Make a key
          <ArrowUpRight aria-hidden="true" />
        </Button>
        {offer ? (
          <Button
            onClick={() => setTrackerOffer(id, undefined)}
            size="sm"
            title="Takes it out of your synced settings"
            type="button"
            variant="ghost"
          >
            Stop offering it
          </Button>
        ) : null}
      </div>
    </form>
  )
}
