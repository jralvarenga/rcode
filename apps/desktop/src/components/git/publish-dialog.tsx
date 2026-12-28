import { Button } from "@repo/ui/components/button"
import { Input } from "@repo/ui/components/input"
import { Spinner } from "@repo/ui/components/spinner"
import { ToggleGroup, ToggleGroupItem } from "@repo/ui/components/toggle-group"
import { Globe, Lock } from "lucide-react"
import { type ReactNode, useId, useState } from "react"

import { ComposeDialog } from "@/components/git/compose-dialog"
import { HostPicker } from "@/components/git/host-picker"
import { TitleField } from "@/components/git/title-field"
import { useHostStatuses } from "@/hooks/accounts/use-host-status"
import { useGitStatus } from "@/hooks/git/use-git-status"
import { usePublish } from "@/hooks/git/use-publish"
import { useSettings } from "@/hooks/use-settings"
import { codeHosts } from "@/lib/accounts/hosts"
import { describeUncommitted } from "@/lib/git/actions"
import { closeGitDialog, type GitTarget } from "@/lib/git/dialogs"
import { repositoryName } from "@/lib/git/repository-name"
import type { HostId } from "@/models/accounts/connection"
import type { Visibility } from "@/models/git"

interface Props {
  target: GitTarget
  open: boolean
}

const visibilities = [
  { value: "private", label: "Private", icon: Lock },
  { value: "public", label: "Public", icon: Globe },
] as const

/**
 * Makes a repository on a code host for a checkout that has no remote: its
 * name, where it goes and who can see it. Private unless changed.
 */
export function PublishDialog({ target, open }: Props) {
  const id = useId()
  const settings = useSettings()
  const publish = usePublish(target)
  const { data: status } = useGitStatus(target.checkout, true)
  const queries = useHostStatuses()
  const [picked, setPicked] = useState<HostId>()
  const [writtenName, setName] = useState<string>()
  const [writtenOwner, setOwner] = useState<string>()
  const [wanted, setWanted] = useState<Visibility>("private")

  const accounts = new Map(
    queries
      .flatMap(({ data }) => data ?? [])
      .map(({ id, accounts }) => {
        const usable = accounts.filter(({ error }) => !error)
        return [id, usable.find(({ active }) => active) ?? usable[0]]
      })
  )
  const ready = codeHosts.filter(({ id }) => accounts.get(id))
  const host = ready.find(({ id }) => id === picked) ?? ready[0]
  const account = host && accounts.get(host.id)
  const name = writtenName ?? (status ? repositoryName(status.root) : "")
  const owner = writtenOwner ?? account?.login ?? ""
  const repository = `${owner.trim()}/${name.trim()}`
  // Origin has no public repositories.
  const isPrivateOnly = host?.id === "origin"
  const visibility = isPrivateOnly ? "private" : wanted
  // GitLab's groups can be inside others. Everywhere else it's one name.
  const isReady =
    /^[^/\s]+$/.test(name.trim()) &&
    (host?.id === "gitlab" ? /^[^/\s]+(\/[^/\s]+)*$/ : /^[^/\s]+$/).test(
      owner.trim()
    )
  const uncommitted = status && describeUncommitted(status.files.length)
  const isPending = publish.isPending

  function submit(): void {
    if (!host || !account || !status || !isReady || isPending) return
    publish.mutate(
      { host: host.id, hostname: account.hostname, repository, visibility },
      { onSuccess: closeGitDialog }
    )
  }

  return (
    <ComposeDialog
      actions={
        <Button
          disabled={!host || !status || !isReady || isPending}
          size="sm"
          type="submit"
        >
          {isPending && <Spinner />}
          {isPending ? "Publishing…" : "Publish"}
        </Button>
      }
      description="Creates it on a code host, and pushes your commits there."
      isBusy={isPending}
      onClose={closeGitDialog}
      onSubmit={submit}
      open={open}
      title="Publish repository"
      tools={
        account && (
          <p className="min-w-0 truncate px-2 text-xs text-muted-foreground">
            {account.hostname}/{repository}
          </p>
        )
      }
    >
      <div
        className="flex min-h-0 scroll-fade flex-col overflow-y-auto px-5 pt-5 pb-3"
        inert={isPending}
      >
        <TitleField
          aria-label="Repository name"
          autoCapitalize="off"
          autoFocus
          onChange={(event) => setName(event.target.value)}
          placeholder="Repository name"
          spellCheck={false}
          value={name}
        />
        <div className="mt-4 flex flex-col divide-y divide-border/60">
          <Row label="Host">
            <HostPicker
              accounts={accounts}
              isReading={queries.some(({ isPending }) => isPending)}
              onConnect={() => {
                closeGitDialog()
                settings.open("accounts")
              }}
              onPick={(next) => {
                setPicked(next)
                setOwner(undefined)
              }}
              selected={host?.id}
            />
          </Row>
          <Row htmlFor={`${id}-owner`} label="Owner">
            <Input
              autoCapitalize="off"
              autoComplete="off"
              className="h-8 w-48"
              disabled={!host}
              id={`${id}-owner`}
              onChange={(event) => setOwner(event.target.value)}
              placeholder={
                host?.id === "gitlab" ? "You or a group" : "You or a team"
              }
              spellCheck={false}
              value={owner}
            />
          </Row>
          <Row label="Who can see it">
            <ToggleGroup
              aria-label="Who can see it"
              className="w-48 rounded-lg bg-muted/50 p-1"
              deselectable={false}
              onValueChange={([value]) => {
                const next = visibilities.find((item) => item.value === value)
                if (next) setWanted(next.value)
              }}
              size="sm"
              spacing={1}
              value={[visibility]}
            >
              {visibilities.map(({ value, label, icon: Icon }) => (
                <ToggleGroupItem
                  className="h-6 flex-1 font-normal text-muted-foreground hover:bg-foreground/5 aria-pressed:bg-foreground/10 aria-pressed:text-foreground"
                  disabled={value === "public" && isPrivateOnly}
                  key={value}
                  title={
                    value === "public" && isPrivateOnly
                      ? "Origin only has private repositories"
                      : undefined
                  }
                  value={value}
                >
                  <Icon aria-hidden="true" className="size-3.5" />
                  {label}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
          </Row>
        </div>
        {uncommitted && (
          <p className="pt-2 pb-1 text-xs text-muted-foreground">
            {uncommitted}
          </p>
        )}
      </div>
    </ComposeDialog>
  )
}

interface RowProps {
  label: string
  htmlFor?: string
  children: ReactNode
}

function Row({ label, htmlFor, children }: RowProps) {
  return (
    <div className="flex min-h-12 items-center justify-between gap-4">
      {htmlFor ? (
        <label className="text-muted-foreground" htmlFor={htmlFor}>
          {label}
        </label>
      ) : (
        <span className="text-muted-foreground">{label}</span>
      )}
      {children}
    </div>
  )
}
