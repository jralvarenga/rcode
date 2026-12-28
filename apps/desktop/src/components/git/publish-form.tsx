import { Button } from "@repo/ui/components/button"
import { DialogFooter } from "@repo/ui/components/dialog"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
  InputGroupText,
} from "@repo/ui/components/input-group"
import { RadioGroup } from "@repo/ui/components/radio-group"
import { Spinner } from "@repo/ui/components/spinner"
import { Globe, Lock } from "lucide-react"
import { type FormEvent, useId, useState } from "react"

import { ChoiceCard } from "@/components/git/choice-card"
import { HostIcon } from "@/components/host-icon"
import type { PublishVariables } from "@/hooks/git/use-publish"
import { useSettings } from "@/hooks/use-settings"
import { codeHosts } from "@/lib/accounts/hosts"
import { describeUncommitted } from "@/lib/git/actions"
import { closeGitDialog } from "@/lib/git/dialogs"
import { repositoryName } from "@/lib/git/repository-name"
import type { HostId, HostStatus } from "@/models/accounts/connection"
import type { GitStatus, Visibility } from "@/models/git"

interface Props {
  status: GitStatus
  statuses: HostStatus[]
  isPending: boolean
  onPublish: (variables: PublishVariables) => void
}

/** Picks the host, the name and who can see it. Private unless changed. */
export function PublishForm({ status, statuses, isPending, onPublish }: Props) {
  const id = useId()
  const settings = useSettings()
  const [picked, setPicked] = useState<HostId>()
  const [written, setWritten] = useState<string>()
  const [wanted, setWanted] = useState<Visibility>("private")

  const accounts = new Map(
    statuses.map(({ id, accounts }) => {
      const usable = accounts.filter(({ error }) => !error)
      return [id, usable.find(({ active }) => active) ?? usable[0]]
    })
  )
  const ready = codeHosts.filter(({ id }) => accounts.get(id))
  const rest = codeHosts.filter(({ id }) => !accounts.get(id))
  const host = ready.find(({ id }) => id === picked) ?? ready[0]
  const account = host && accounts.get(host.id)
  const name = repositoryName(status.root)
  const repository =
    written ?? (account?.login ? `${account.login}/${name}` : name)
  // Origin has no public repositories.
  const isPrivateOnly = host?.id === "origin"
  const visibility = isPrivateOnly ? "private" : wanted
  const isReady = /^[^/\s]+(\/[^/\s]+)+$/.test(repository.trim())
  const uncommitted = describeUncommitted(status.files.length)

  function submit(event: FormEvent): void {
    event.preventDefault()
    if (!host || !account || !isReady || isPending) return
    onPublish({
      host: host.id,
      hostname: account.hostname,
      repository: repository.trim(),
      visibility,
    })
  }

  function openAccounts(): void {
    closeGitDialog()
    settings.open("accounts")
  }

  return (
    <form className="flex min-w-0 flex-col gap-4" onSubmit={submit}>
      <div className="flex flex-col gap-1.5">
        <span className="text-sm font-medium" id={`${id}-host`}>
          Host
        </span>
        <RadioGroup
          aria-labelledby={`${id}-host`}
          className="grid grid-cols-2 gap-2"
          disabled={isPending}
          onValueChange={(value) => {
            setPicked(value as HostId)
            setWritten(undefined)
          }}
          value={host?.id ?? ""}
        >
          {ready.map(({ id: hostId, name }) => (
            <ChoiceCard
              detail={accounts.get(hostId)?.login ?? undefined}
              icon={<HostIcon host={hostId} />}
              id={`${id}-${hostId}`}
              key={hostId}
              label={name}
              value={hostId}
            />
          ))}
          {rest.map(({ id: hostId, name }) => (
            <div
              className="flex items-center gap-2.5 rounded-lg border border-dashed px-3 py-2 text-sm"
              key={hostId}
            >
              <HostIcon className="opacity-60" host={hostId} />
              <span className="min-w-0 flex-1 truncate text-muted-foreground">
                {name}
              </span>
              <Button
                aria-label={`Connect ${name}`}
                disabled={isPending}
                onClick={openAccounts}
                size="sm"
                type="button"
                variant="ghost"
              >
                Connect
              </Button>
            </div>
          ))}
        </RadioGroup>
      </div>
      {host && (
        <>
          <div className="flex flex-col gap-1.5">
            <label className="text-sm font-medium" htmlFor={`${id}-name`}>
              Repository
            </label>
            <InputGroup>
              <InputGroupAddon>
                <InputGroupText className="font-mono text-xs">
                  {account?.hostname}/
                </InputGroupText>
              </InputGroupAddon>
              <InputGroupInput
                autoCapitalize="off"
                autoComplete="off"
                autoFocus
                className="pl-0.5! font-mono md:text-xs"
                id={`${id}-name`}
                onChange={(event) => setWritten(event.target.value)}
                placeholder="owner/name"
                readOnly={isPending}
                spellCheck={false}
                value={repository}
              />
            </InputGroup>
          </div>
          <div className="flex flex-col gap-1.5">
            <span className="text-sm font-medium" id={`${id}-visibility`}>
              Visibility
            </span>
            <RadioGroup
              aria-labelledby={`${id}-visibility`}
              className="grid grid-cols-2 gap-2"
              disabled={isPending}
              onValueChange={(value) => setWanted(value as Visibility)}
              value={visibility}
            >
              <ChoiceCard
                detail="Only people you invite"
                icon={<Lock aria-hidden="true" className="size-4 shrink-0" />}
                id={`${id}-private`}
                label="Private"
                value="private"
              />
              <ChoiceCard
                detail={
                  isPrivateOnly ? "Not on Origin" : "Anyone on the internet"
                }
                disabled={isPrivateOnly}
                icon={<Globe aria-hidden="true" className="size-4 shrink-0" />}
                id={`${id}-public`}
                label="Public"
                value="public"
              />
            </RadioGroup>
          </div>
        </>
      )}
      {uncommitted && (
        <p className="text-sm text-muted-foreground">{uncommitted}</p>
      )}
      <DialogFooter>
        <Button
          disabled={isPending}
          onClick={closeGitDialog}
          type="button"
          variant="ghost"
        >
          Cancel
        </Button>
        <Button disabled={!host || !isReady || isPending} type="submit">
          {isPending && <Spinner />}
          {isPending ? "Publishing…" : "Publish"}
        </Button>
      </DialogFooter>
    </form>
  )
}
