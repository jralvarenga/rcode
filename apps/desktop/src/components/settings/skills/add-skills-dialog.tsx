import { Button } from "@repo/ui/components/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@repo/ui/components/dialog"
import { Spinner } from "@repo/ui/components/spinner"
import { useState } from "react"

import { OfferedSkillRow } from "@/components/settings/skills/offered-skill-row"
import { RepositoryForm } from "@/components/settings/sync/repository-form"
import { useInstallSkills, useSkillSource } from "@/hooks/skills/use-skills"
import { describeSource } from "@/lib/skills/describe"

interface Props {
  onClose: () => void
}

/** Finds the skills of a repository, and installs the ones chosen. */
export function AddSkillsDialog({ onClose }: Props) {
  const look = useSkillSource()
  const install = useInstallSkills()
  const [chosen, setChosen] = useState<readonly string[]>([])
  const offered = look.data?.skills ?? []
  const free = offered
    .filter(({ isAdded, isTaken }) => !isAdded && !isTaken)
    .map(({ name }) => name)
  const isAll = free.length > 0 && chosen.length === free.length

  function find(text: string): void {
    setChosen([])
    look.mutate(text)
  }

  function add(): void {
    if (!look.data) return
    const { source, commit } = look.data
    install.mutate([{ source, commit, names: [...chosen] }], {
      onSuccess: onClose,
    })
  }

  return (
    <Dialog onOpenChange={(open) => !open && onClose()} open>
      <DialogContent className="flex max-h-[min(40rem,calc(100svh-4rem))] flex-col gap-0 p-0 sm:max-w-xl">
        <header className="flex flex-col gap-1 px-6 pt-6 pb-4">
          <DialogTitle className="pr-8">Add skills</DialogTitle>
          <DialogDescription>
            Every agent gets them. Agents follow what a skill says, so only add
            ones you trust.
          </DialogDescription>
        </header>
        <div className="px-6 pb-5">
          <RepositoryForm
            detail="A GitHub repository, or an https or SSH link to any other."
            isPending={look.isPending}
            label="Repository"
            onSubmit={find}
            placeholder="owner/name"
            submitLabel="Find skills"
          />
        </div>
        {look.data && (
          <>
            <div className="flex items-center gap-3 border-t px-6 py-2">
              <p className="min-w-0 flex-1 truncate font-mono text-xs text-muted-foreground">
                {describeSource(look.data.source)}
              </p>
              {free.length > 1 && (
                <Button
                  disabled={install.isPending}
                  onClick={() => setChosen(isAll ? [] : free)}
                  size="xs"
                  variant="ghost"
                >
                  {isAll ? "Choose none" : `Choose all ${free.length}`}
                </Button>
              )}
            </div>
            <div className="min-h-0 flex-1 scroll-fade overflow-y-auto overscroll-contain px-6 pb-2">
              <ul className="divide-y">
                {offered.map((skill) => (
                  <OfferedSkillRow
                    isChosen={chosen.includes(skill.name)}
                    isDisabled={install.isPending}
                    key={skill.name}
                    onChoose={(isChosen) =>
                      setChosen((names) =>
                        isChosen
                          ? [...names, skill.name]
                          : names.filter((name) => name !== skill.name)
                      )
                    }
                    skill={skill}
                  />
                ))}
              </ul>
            </div>
            <footer className="flex justify-end gap-2 border-t px-6 py-4">
              <Button onClick={onClose} variant="ghost">
                Cancel
              </Button>
              <Button
                disabled={!chosen.length || install.isPending}
                onClick={add}
              >
                {install.isPending && <Spinner />}
                {chosen.length
                  ? `Install ${chosen.length} ${chosen.length === 1 ? "skill" : "skills"}`
                  : "Install"}
              </Button>
            </footer>
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}
