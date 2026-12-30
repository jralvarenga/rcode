import { Button } from "@repo/ui/components/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@repo/ui/components/dialog"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@repo/ui/components/select"
import { Spinner } from "@repo/ui/components/spinner"
import { ToggleGroup, ToggleGroupItem } from "@repo/ui/components/toggle-group"
import { Globe, Lock } from "lucide-react"
import { useState } from "react"

import { HostTiles } from "@/components/git/host-tiles"
import { PublishRoute } from "@/components/git/publish-route"
import { RepositoryAddress } from "@/components/git/repository-address"
import { useHostStatuses } from "@/hooks/accounts/use-host-status"
import { useGitStatus } from "@/hooks/git/use-git-status"
import { usePublish } from "@/hooks/git/use-publish"
import { useSingleRun } from "@/hooks/git/use-single-run"
import { useSettings } from "@/hooks/use-settings"
import { publishHosts } from "@/lib/accounts/hosts"
import { describeUncommitted } from "@/lib/git/actions"
import { closeGitDialog, type GitTarget } from "@/lib/git/dialogs"
import { repositoryName } from "@/lib/git/repository-name"
import { findProject, folderProject } from "@/lib/projects/projects"
import { useProjectStore } from "@/lib/projects/store"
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
  const settings = useSettings()
  const publish = usePublish(target)
  const runOnce = useSingleRun()
  const projects = useProjectStore((state) => state.projects)
  const project =
    findProject(projects, target.folder) ?? folderProject(target.folder)
  const { data: status } = useGitStatus(target.checkout, true)
  const queries = useHostStatuses()
  const [picked, setPicked] = useState<HostId>()
  const [pickedServer, setPickedServer] = useState<string>()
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
  const ready = publishHosts.filter(({ id }) => accounts.get(id))
  const host = ready.find(({ id }) => id === picked) ?? ready[0]
  const isSelfHosted =
    host?.id === "forgejo" || host?.id === "bitbucketDataCenter"
  const servers = isSelfHosted
    ? (queries
        .find(({ data }) => data?.id === host.id)
        ?.data?.accounts.filter(({ active, error }) => active && !error) ?? [])
    : []
  const account =
    servers.find(({ key }) => key === pickedServer) ??
    (host && accounts.get(host.id))
  const serverItems = servers.map(({ key, hostname }) => ({
    value: key,
    label: hostname,
  }))
  const name = writtenName ?? (status ? repositoryName(status.root) : "")
  const owner =
    writtenOwner ??
    (host?.id === "bitbucketDataCenter" ? "" : account?.login) ??
    ""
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
  const isReading = queries.some(({ isPending }) => isPending)

  async function submit(): Promise<void> {
    if (!host || !account || !status || !isReady || isPending) return
    await publish
      .mutateAsync({
        host: host.id,
        hostname: account.hostname,
        repository,
        visibility,
      })
      // A failed one shows its toast and keeps what was written.
      .then(closeGitDialog, () => undefined)
  }

  return (
    <Dialog
      onOpenChange={(next) => {
        if (!next && !isPending) closeGitDialog()
      }}
      open={open}
    >
      <DialogContent
        className="block overflow-hidden rounded-2xl p-0 motion-reduce:animate-none sm:max-w-[27rem]"
        initialFocus="[data-publish-name]"
      >
        <form
          className="flex max-h-[calc(100svh-3rem)] scroll-fade flex-col overflow-y-auto"
          onSubmit={(event) => {
            event.preventDefault()
            void runOnce(submit)
          }}
        >
          <PublishRoute
            host={host?.id}
            isMoving={isPending}
            project={project}
            visibility={visibility}
          />
          <div className="flex flex-col items-center gap-1 px-5 text-center">
            <DialogTitle className="text-lg">
              {host ? `Publish to ${host.name}` : "Publish repository"}
            </DialogTitle>
            <DialogDescription className="text-balance">
              {host
                ? `Creates a ${visibility} repository and pushes your commits.`
                : isReading
                  ? "Looking for your accounts…"
                  : "Connect a host to put your code there."}
            </DialogDescription>
          </div>
          <div className="flex flex-col gap-3 px-5 pt-5 pb-5" inert={isPending}>
            <HostTiles
              accounts={accounts}
              isReading={isReading}
              onConnect={() => {
                closeGitDialog()
                settings.open("accounts")
              }}
              onPick={(next) => {
                setPicked(next)
                setPickedServer(undefined)
                setOwner(undefined)
              }}
              selected={host?.id}
            />
            {host && account && (
              <>
                {serverItems.length > 1 ? (
                  <Select
                    items={serverItems}
                    value={account.key}
                    onValueChange={(key) => {
                      if (key) {
                        setPickedServer(key)
                        setOwner(undefined)
                      }
                    }}
                  >
                    <SelectTrigger aria-label="Server" className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent alignItemWithTrigger={false}>
                      {serverItems.map(({ value, label }) => (
                        <SelectItem key={value} value={value}>
                          {label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                ) : null}
                <RepositoryAddress
                  hostname={account.hostname.replace(/^https:\/\//, "")}
                  name={name}
                  onNameChange={setName}
                  onOwnerChange={setOwner}
                  owner={owner}
                  ownerPlaceholder={
                    host.id === "gitlab"
                      ? "group"
                      : host.id === "bitbucketDataCenter"
                        ? "project key"
                        : "owner"
                  }
                />
                <ToggleGroup
                  aria-label="Who can see it"
                  className="w-full rounded-xl bg-muted/50 p-1"
                  deselectable={false}
                  onValueChange={([value]) => {
                    const next = visibilities.find(
                      (item) => item.value === value
                    )
                    if (next) setWanted(next.value)
                  }}
                  spacing={1}
                  value={[visibility]}
                >
                  {visibilities.map(({ value, label, icon: Icon }) => (
                    <ToggleGroupItem
                      className="h-8 flex-1 rounded-lg font-normal text-muted-foreground hover:bg-foreground/5 aria-pressed:bg-foreground/10 aria-pressed:text-foreground"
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
                <Button
                  className="mt-2 h-10 w-full rounded-xl"
                  disabled={!status || !isReady || isPending}
                  type="submit"
                >
                  {isPending && <Spinner />}
                  {isPending ? "Publishing…" : "Publish"}
                </Button>
              </>
            )}
            {host && uncommitted && (
              <p className="text-center text-xs text-muted-foreground">
                {uncommitted}
              </p>
            )}
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}
