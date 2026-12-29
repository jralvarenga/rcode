import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@repo/ui/components/alert-dialog"
import { Laptop, RefreshCw } from "lucide-react"

import { AgentIcon } from "@/components/agent-icon"
import { RemovedPlace } from "@/components/settings/skills/removed-place"
import { useRemoveSkill } from "@/hooks/skills/use-skills"
import { useSettingsSync } from "@/lib/settings/sync"
import { describeSource, listAgents } from "@/lib/skills/describe"
import type { Skill } from "@/models/skills"

interface Props {
  skill: Skill
  open: boolean
  onOpenChange: (open: boolean) => void
}

/** Asks before a skill goes, and shows every place it goes from. */
export function RemoveSkillDialog({ skill, open, onOpenChange }: Props) {
  const { name, agents, status, source } = skill
  const remove = useRemoveSkill(name)
  const isSynced = useSettingsSync((state) => state.repository !== null)
  const hasFiles = status !== "waiting" && status !== "missing"
  const isEmpty = !agents.length && !hasFiles && !isSynced

  return (
    <AlertDialog onOpenChange={onOpenChange} open={open}>
      <AlertDialogContent className="gap-5 rounded-2xl motion-reduce:animate-none data-[size=default]:sm:max-w-md">
        <AlertDialogHeader>
          <AlertDialogTitle className="wrap-anywhere">
            Remove {name}?
          </AlertDialogTitle>
          <AlertDialogDescription>
            {status === "waiting"
              ? "It was never installed on this computer."
              : "You can add it again from "}
            {status !== "waiting" && (
              <span className="font-mono text-xs wrap-anywhere text-foreground">
                {describeSource(source)}
              </span>
            )}
          </AlertDialogDescription>
        </AlertDialogHeader>
        {!isEmpty && (
          <ul
            aria-label="Where it goes from"
            className="divide-y rounded-xl border bg-muted/30"
          >
            {agents.map((agent) => (
              <RemovedPlace
                detail="Stops using it"
                icon={<AgentIcon agent={agent} />}
                key={agent}
                name={listAgents([agent])}
              />
            ))}
            {hasFiles && (
              <RemovedPlace
                detail={
                  status === "changed"
                    ? "Your changes to it are lost"
                    : "Its files are deleted"
                }
                icon={<Laptop />}
                isWarning={status === "changed"}
                name="This computer"
              />
            )}
            {isSynced && (
              <RemovedPlace
                detail="Removed when they sync"
                icon={<RefreshCw />}
                name="Your other computers"
              />
            )}
          </ul>
        )}
        <AlertDialogFooter>
          <AlertDialogCancel>Keep it</AlertDialogCancel>
          <AlertDialogAction
            onClick={() => {
              onOpenChange(false)
              remove.mutate()
            }}
            variant="destructive"
          >
            Remove skill
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
