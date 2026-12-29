import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@repo/ui/components/dialog"
import { useId, useState } from "react"

import { SkillChooser } from "@/components/settings/skills/skill-chooser"
import { SourceBar } from "@/components/settings/skills/source-bar"
import { SourceStart } from "@/components/settings/skills/source-start"
import { useInstallSkills, useSkillSource } from "@/hooks/skills/use-skills"
import { describeSource } from "@/lib/skills/describe"
import { listSources } from "@/lib/skills/search"
import type { Skills } from "@/models/skills"

interface Props {
  /** What is on this computer. */
  here: Skills
  onClose: () => void
}

/** Finds the skills of a repository, to read them and install some. */
export function AddSkillsDialog({ here, onClose }: Props) {
  const look = useSkillSource()
  const install = useInstallSkills()
  const barId = useId()
  const [text, setText] = useState("")
  /** What the bar said when the skills were looked for. */
  const [asked, setAsked] = useState("")
  const found = look.data

  /** Looks in a repository, which the bar can name in a shorter way. */
  function find(source: string, name = source): void {
    setText(name)
    setAsked(name)
    look.mutate(source)
  }

  return (
    <Dialog onOpenChange={(open) => !open && onClose()} open>
      <DialogContent
        className="flex h-[min(38rem,calc(100svh-4rem))] flex-col gap-0 overflow-hidden rounded-2xl p-0 motion-reduce:animate-none sm:max-w-[min(54rem,calc(100vw-4rem))]"
        initialFocus={`#${CSS.escape(barId)}`}
      >
        <DialogTitle className="sr-only">Add skills</DialogTitle>
        <DialogDescription className="sr-only">
          Find the skills of a Git repository, read them and choose which ones
          your agents get.
        </DialogDescription>
        <SourceBar
          id={barId}
          isFound={Boolean(found) && asked === text.trim()}
          isPending={look.isPending}
          onChange={setText}
          onFind={() => find(text.trim())}
          value={text}
        />
        {found ? (
          <SkillChooser
            agents={here.agents}
            isInstalling={install.isPending}
            key={look.submittedAt}
            onInstall={(names) =>
              install.mutate(
                [{ source: found.source, commit: found.commit, names }],
                { onSuccess: onClose }
              )
            }
            skills={found.skills}
          />
        ) : (
          <SourceStart
            onPick={(source) => find(source, describeSource(source))}
            pending={look.isPending ? asked : undefined}
            sources={listSources(here.skills)}
          />
        )}
      </DialogContent>
    </Dialog>
  )
}
