import { Button } from "@repo/ui/components/button"
import { Checkbox } from "@repo/ui/components/checkbox"
import { Input } from "@repo/ui/components/input"
import { ToggleGroup, ToggleGroupItem } from "@repo/ui/components/toggle-group"
import { Folder, FolderGit2, FolderOpen } from "lucide-react"
import { useId, useState } from "react"

import { SavedWorktrees } from "@/components/settings/worktrees/saved-worktrees"
import { SettingRow } from "@/components/settings/worktrees/setting-row"
import { normalizeBranchName } from "@/lib/chat/branches"
import { DEFAULT_BRANCH_PREFIX, usePreferences } from "@/lib/chat/preferences"
import { pickFolder } from "@/lib/chat/workspaces"
import { branchName } from "@/lib/worktrees/branch-name"
import {
  DEFAULT_LOCATION,
  examplePath,
  locationError,
} from "@/lib/worktrees/location"

const places = [
  {
    value: "checkout",
    title: "Main checkout",
    icon: Folder,
    description: "They share the project’s folder and its current branch.",
  },
  {
    value: "worktree",
    title: "New worktree",
    icon: FolderGit2,
    description: "Each has its own folder and a new branch.",
  },
] as const

/** When chats get a worktree and where it goes, and the ones there are. */
export function WorktreesPage() {
  const id = useId()
  const preferences = usePreferences()
  const { worktreesFolder, newChatsIn, worktreesFromRemote } = preferences
  const [location, setLocation] = useState(worktreesFolder ?? "")
  const [prefix, setPrefix] = useState(
    preferences.worktreeBranchPrefix ?? DEFAULT_BRANCH_PREFIX
  )
  const isPrefixChosen = preferences.worktreeBranchPrefix !== undefined
  const problem = locationError(location)
  // Checked with a name after it, since a prefix can end in a slash.
  const example = branchName("Fix login", prefix)
  const isPrefixValid = normalizeBranchName(example) === example

  /** Keeps a location that works, or goes back to the default without one. */
  function saveLocation(next: string): void {
    setLocation(next)
    if (locationError(next)) return
    preferences.setWorktreesFolder(next.trim() || undefined)
  }

  return (
    <div className="flex max-w-xl flex-col gap-8">
      <div className="flex flex-col divide-y rounded-xl border px-4">
        <SettingRow
          control={
            <ToggleGroup
              aria-labelledby={`${id}-places`}
              className="rounded-lg bg-muted/50 p-1"
              deselectable={false}
              onValueChange={([value]) => {
                const place = places.find((place) => place.value === value)
                if (place) preferences.setNewChatsIn(place.value)
              }}
              size="sm"
              spacing={1}
              value={[newChatsIn ?? "checkout"]}
            >
              {places.map(({ value, title, icon: Icon }) => (
                <ToggleGroupItem
                  className="font-normal text-muted-foreground hover:bg-foreground/5 aria-pressed:bg-foreground/10 aria-pressed:text-foreground"
                  key={value}
                  value={value}
                >
                  <Icon aria-hidden="true" className="size-3.5" />
                  {title}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
          }
          detail={
            newChatsIn ? (
              <span className="flex flex-wrap items-center gap-x-2">
                {places.find(({ value }) => value === newChatsIn)?.description}
                <Button
                  className="h-auto p-0 text-xs"
                  onClick={() => preferences.setNewChatsIn(undefined)}
                  variant="link"
                >
                  Let projects choose
                </Button>
              </span>
            ) : (
              "Not chosen here, so a project’s rcode.json can choose. Without one, the main checkout."
            )
          }
          title={<span id={`${id}-places`}>New chats start in</span>}
        />
        <SettingRow
          control={
            <Input
              aria-describedby={`${id}-prefix-description`}
              aria-invalid={!isPrefixValid}
              autoComplete="off"
              className="w-40 font-mono"
              id={`${id}-prefix`}
              onChange={(event) => {
                const next = event.target.value
                setPrefix(next)
                const name = branchName("Fix login", next)
                if (normalizeBranchName(name) === name) {
                  preferences.setWorktreeBranchPrefix(next.trim())
                }
              }}
              placeholder="No prefix"
              spellCheck={false}
              value={prefix}
            />
          }
          detail={
            !isPrefixValid ? (
              "Git doesn’t accept branches that start like this."
            ) : isPrefixChosen ? (
              <span className="flex flex-wrap items-center gap-x-2">
                <span className="font-mono text-xs wrap-anywhere">
                  {example}
                </span>
                <Button
                  className="h-auto p-0 text-xs"
                  onClick={() => {
                    setPrefix(DEFAULT_BRANCH_PREFIX)
                    preferences.setWorktreeBranchPrefix(undefined)
                  }}
                  variant="link"
                >
                  Let projects choose
                </Button>
              </span>
            ) : (
              <>
                <span className="font-mono text-xs wrap-anywhere">
                  {example}
                </span>{" "}
                unless a project’s rcode.json names another prefix.
              </>
            )
          }
          detailId={`${id}-prefix-description`}
          isInvalid={!isPrefixValid}
          title={<label htmlFor={`${id}-prefix`}>Branch prefix</label>}
        />
        <SettingRow
          control={
            <Checkbox
              aria-describedby={`${id}-remote-description`}
              checked={worktreesFromRemote}
              id={`${id}-remote`}
              onCheckedChange={(checked) =>
                preferences.setWorktreesFromRemote(checked === true)
              }
            />
          }
          detail="Fetches from origin before making a worktree."
          detailId={`${id}-remote-description`}
          title={
            <label htmlFor={`${id}-remote`}>Start from the latest remote</label>
          }
        />
        <SettingRow
          control={
            <div className="flex w-full gap-2">
              <Input
                aria-describedby={`${id}-location-description`}
                aria-invalid={Boolean(problem)}
                autoComplete="off"
                className="flex-1 font-mono"
                id={`${id}-location`}
                onChange={(event) => saveLocation(event.target.value)}
                placeholder={DEFAULT_LOCATION}
                spellCheck={false}
                value={location}
              />
              {location && (
                <Button onClick={() => saveLocation("")} variant="ghost">
                  Reset
                </Button>
              )}
              <Button
                onClick={() =>
                  void pickFolder().then((folder) => {
                    if (folder) saveLocation(folder)
                  })
                }
                variant="outline"
              >
                <FolderOpen />
                Choose…
              </Button>
            </div>
          }
          detail={
            problem ?? (
              <span className="font-mono text-xs wrap-anywhere">
                {examplePath(location)}
              </span>
            )
          }
          detailId={`${id}-location-description`}
          isInvalid={Boolean(problem)}
          isStacked
          title={<label htmlFor={`${id}-location`}>Saved in</label>}
        />
      </div>
      <SavedWorktrees />
    </div>
  )
}
