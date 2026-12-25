import { Button } from "@repo/ui/components/button"
import { Checkbox } from "@repo/ui/components/checkbox"
import { Input } from "@repo/ui/components/input"
import { RadioGroup, RadioGroupItem } from "@repo/ui/components/radio-group"
import { FolderOpen } from "lucide-react"
import { useId, useState } from "react"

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
    value: "worktree",
    title: "New worktree",
    description:
      "Each chat starts on a new branch in a folder of its own. It can go on to more branches and pull requests there.",
  },
  {
    value: "checkout",
    title: "Main checkout",
    description:
      "Chats of a project share its folder. Each still starts on a new branch, unless an agent is working there.",
  },
] as const

/** Where worktrees are kept, and when chats get one. */
export function WorktreesPage() {
  const id = useId()
  const preferences = usePreferences()
  const { worktreesFolder, newChatsIn, worktreesFromRemote } = preferences
  const [location, setLocation] = useState(worktreesFolder ?? "")
  const [prefix, setPrefix] = useState(preferences.worktreeBranchPrefix)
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
      <section className="flex flex-col gap-4">
        <header className="flex flex-col gap-1">
          <h3 className="text-base font-medium">
            <label htmlFor={`${id}-location`}>Location</label>
          </h3>
          <p className="text-muted-foreground">
            Where new worktrees are saved. The ones you have stay where they
            are.
          </p>
        </header>
        <div className="flex flex-col gap-2">
          <div className="flex gap-2">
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
            {location && (
              <Button onClick={() => saveLocation("")} variant="ghost">
                Reset
              </Button>
            )}
          </div>
          <p
            className={problem ? "text-destructive" : "text-muted-foreground"}
            id={`${id}-location-description`}
          >
            {problem ?? (
              <>
                For example{" "}
                <span className="font-mono text-xs wrap-anywhere">
                  {examplePath(location)}
                </span>
              </>
            )}
          </p>
        </div>
      </section>
      <section className="flex flex-col gap-4">
        <header className="flex flex-col gap-1">
          <h3 className="text-base font-medium" id={`${id}-places`}>
            New chats work in
          </h3>
          <p className="text-muted-foreground">
            You can change it for each chat before its first message.
          </p>
        </header>
        <RadioGroup
          aria-labelledby={`${id}-places`}
          onValueChange={(value) => {
            const place = places.find((place) => place.value === value)
            if (place) preferences.setNewChatsIn(place.value)
          }}
          value={newChatsIn}
        >
          {places.map(({ value, title, description }) => (
            <div className="flex gap-3 py-1" key={value}>
              <RadioGroupItem
                aria-describedby={`${id}-${value}-description`}
                className="mt-1"
                id={`${id}-${value}`}
                value={value}
              />
              <label className="flex-1" htmlFor={`${id}-${value}`}>
                <span className="block font-medium">{title}</span>
                <span
                  className="block text-muted-foreground"
                  id={`${id}-${value}-description`}
                >
                  {description}
                </span>
              </label>
            </div>
          ))}
        </RadioGroup>
      </section>
      <section className="flex flex-col gap-4">
        <h3 className="text-base font-medium">Branches</h3>
        <div className="flex gap-3 py-1">
          <Checkbox
            aria-describedby={`${id}-remote-description`}
            checked={worktreesFromRemote}
            className="mt-1"
            id={`${id}-remote`}
            onCheckedChange={(checked) =>
              preferences.setWorktreesFromRemote(checked === true)
            }
          />
          <label className="flex-1" htmlFor={`${id}-remote`}>
            <span className="block font-medium">
              Start from the latest remote commit
            </span>
            <span
              className="block text-muted-foreground"
              id={`${id}-remote-description`}
            >
              Fetches the branch from origin first. Otherwise a worktree starts
              from the branch as you have it here.
            </span>
          </label>
        </div>
        <div className="flex items-center justify-between gap-4 py-1">
          <label className="flex-1" htmlFor={`${id}-prefix`}>
            <span className="block font-medium">Branch prefix</span>
            <span
              className={
                isPrefixValid
                  ? "block text-muted-foreground"
                  : "block text-destructive"
              }
            >
              {isPrefixValid ? (
                <>
                  Named after the chat, like{" "}
                  <span className="font-mono text-xs">{example}</span>
                </>
              ) : (
                "Git doesn’t accept branches that start like this."
              )}
            </span>
          </label>
          <Input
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
            placeholder={DEFAULT_BRANCH_PREFIX}
            spellCheck={false}
            value={prefix}
          />
        </div>
      </section>
    </div>
  )
}
