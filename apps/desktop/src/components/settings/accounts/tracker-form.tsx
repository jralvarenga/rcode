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
import { connectTracker } from "@/lib/issues/queries"
import { trackerName } from "@/lib/issues/trackers"

interface Props {
  tracker: KeyedTracker
}

/** Takes a tracker's key, which is checked there before it's kept. */
export function TrackerForm({ tracker }: Props) {
  const { id, keyName, placeholder, keyUrl, hint, hasSite } = tracker
  const name = trackerName(id)
  const [site, setSite] = useState("")
  const [email, setEmail] = useState("")
  const [token, setToken] = useState("")
  const connect = useMutation({
    mutationFn: () =>
      connectTracker(id, {
        token: token.trim(),
        ...(hasSite ? { site: site.trim(), email: email.trim() } : {}),
      }),
    onSuccess: () => setToken(""),
    meta: { errorTitle: `Couldn’t connect ${name}` },
  })
  const isReady =
    Boolean(token.trim()) &&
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
            account={null}
            describedBy={describedBy}
            id={inputId}
            isDisabled={connect.isPending}
            isTypedOnly
            label={keyName}
            onAccountChange={() => undefined}
            onChange={setToken}
            placeholder={placeholder}
            value={token}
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
      </div>
    </form>
  )
}
