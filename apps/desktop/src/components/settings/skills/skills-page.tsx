import { Button } from "@repo/ui/components/button"
import { Skeleton } from "@repo/ui/components/skeleton"
import { Spinner } from "@repo/ui/components/spinner"
import { isTauri } from "@tauri-apps/api/core"
import { Plus } from "lucide-react"
import { useState } from "react"

import { LoadFailed } from "@/components/load-failed"
import { AddSkillsDialog } from "@/components/settings/skills/add-skills-dialog"
import { FoundSkills } from "@/components/settings/skills/found-skills"
import { SkillRow } from "@/components/settings/skills/skill-row"
import { useInstallSkills, useSkills } from "@/hooks/skills/use-skills"
import { listAgents } from "@/lib/skills/describe"
import { waitingPicks } from "@/lib/skills/skills"

/** The skills every agent gets, and those already here (FR-RS-1). */
export function SkillsPage() {
  const { data, isError, refetch } = useSkills()
  const [isAdding, setAdding] = useState(false)
  const allow = useInstallSkills()

  if (!isTauri()) {
    return (
      <p className="rounded-xl border border-dashed px-4 py-8 text-center text-sm text-muted-foreground">
        Skills only work in the desktop app.
      </p>
    )
  }
  if (!data) {
    return isError ? (
      <LoadFailed refetch={refetch} title="Couldn’t read your skills">
        Your skills aren’t available right now. Agents keep the ones they have.
      </LoadFailed>
    ) : (
      <Skeleton className="h-16 max-w-2xl rounded-xl" />
    )
  }
  const { skills, found, agents } = data
  const picks = waitingPicks(skills)
  const waiting = picks.flatMap(({ names }) => names).length

  return (
    <div className="flex max-w-2xl flex-col gap-10">
      <section className="flex flex-col gap-3">
        <header className="flex items-start gap-4">
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <h3 className="text-base font-medium">Added by you</h3>
            <p className="text-muted-foreground">
              {agents.length
                ? `Installed on this computer for ${listAgents(agents)}.`
                : "Installed on this computer, for the agents you set up."}
            </p>
          </div>
          <Button onClick={() => setAdding(true)} size="sm">
            <Plus />
            Add skills
          </Button>
        </header>
        {waiting > 1 && (
          <div className="flex items-center gap-4 rounded-xl bg-muted/50 py-2.5 pr-2.5 pl-4">
            <p className="min-w-0 flex-1">
              {waiting} skills from your other computers are waiting. Agents
              follow what a skill says, so check that you know them.
            </p>
            <Button
              disabled={allow.isPending}
              onClick={() => allow.mutate(picks)}
              size="sm"
              variant="outline"
            >
              {allow.isPending && <Spinner />}
              Install all
            </Button>
          </div>
        )}
        {skills.length ? (
          <ul className="divide-y">
            {skills.map((skill) => (
              <SkillRow key={skill.name} skill={skill} />
            ))}
          </ul>
        ) : (
          <p className="rounded-xl border border-dashed px-4 py-8 text-center text-sm text-muted-foreground">
            No skills yet. Add them from any Git repository that has some.
          </p>
        )}
      </section>
      <FoundSkills found={found} />
      {isAdding && (
        <AddSkillsDialog here={data} onClose={() => setAdding(false)} />
      )}
    </div>
  )
}
