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

import { useRemoveSkill } from "@/hooks/skills/use-skills"
import { useSettingsSync } from "@/lib/settings/sync"
import { listAgents } from "@/lib/skills/describe"
import type { Skill } from "@/models/skills"

interface Props {
  skill: Skill
  open: boolean
  onOpenChange: (open: boolean) => void
}

/** Asks before removing a skill, and says everywhere it goes from. */
export function RemoveSkillDialog({ skill, open, onOpenChange }: Props) {
  const { name, agents, status } = skill
  const remove = useRemoveSkill(name)
  const isSynced = useSettingsSync((state) => state.repository !== null)
  return (
    <AlertDialog onOpenChange={onOpenChange} open={open}>
      <AlertDialogContent className="motion-reduce:animate-none">
        <AlertDialogHeader>
          <AlertDialogTitle>Remove {name}?</AlertDialogTitle>
          <AlertDialogDescription>
            {status === "waiting"
              ? "It was never installed on this computer."
              : agents.length
                ? `It’s deleted from this computer, so ${listAgents(agents)} won’t have it any more.`
                : "It’s deleted from this computer."}
            {status === "changed" &&
              " What you changed in its files is lost too."}
            {isSynced &&
              " It also leaves your synced settings, and your other computers remove it."}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction
            onClick={() => {
              onOpenChange(false)
              remove.mutate()
            }}
            variant="destructive"
          >
            Remove
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
