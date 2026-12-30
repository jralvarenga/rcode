import { Button } from "@repo/ui/components/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@repo/ui/components/dropdown-menu"
import { Spinner } from "@repo/ui/components/spinner"
import { cn } from "@repo/ui/lib/utils"
import { ArrowUpRight, Ellipsis, RotateCw, Trash2 } from "lucide-react"
import { useState } from "react"

import { AgentMarks } from "@/components/settings/skills/agent-marks"
import { RemoveSkillDialog } from "@/components/settings/skills/remove-skill-dialog"
import { useInstallSkills, useUpdateSkill } from "@/hooks/skills/use-skills"
import { openLink } from "@/lib/external"
import { describeRepository } from "@/lib/settings/repository"
import { describeSkillStatus, describeSource } from "@/lib/skills/describe"
import type { Skill } from "@/models/skills"

interface Props {
  skill: Skill
}

/** One of rcode's skills: who has it, where it's from, and its controls. */
export function SkillRow({ skill }: Props) {
  const { name, description, source, commit, status, agents } = skill
  const [isRemoving, setRemoving] = useState(false)
  const install = useInstallSkills()
  const update = useUpdateSkill(name)
  const isWaiting = status === "waiting"
  const canInstall =
    isWaiting || status === "updateWaiting" || status === "missing"
  const state = update.isPending
    ? "Looking for a new version"
    : (describeSkillStatus(status) ??
      (update.isSuccess ? (update.data ? "Updated" : "Up to date") : undefined))
  const place = describeSource(source)

  return (
    <li className="flex min-h-16 items-center gap-3 py-3">
      <div className={cn("min-w-0 flex-1", isWaiting && "opacity-70")}>
        <p className="flex min-w-0 items-center gap-2">
          <span className="truncate font-medium">{name}</span>
          <AgentMarks agents={agents} />
        </p>
        <p className="truncate text-muted-foreground" title={description}>
          {description || "No description"}
        </p>
        <p className="flex min-w-0 text-xs leading-5 text-muted-foreground">
          <span
            className={cn("shrink-0", status === "missing" && "text-warning")}
            role="status"
          >
            {state}
          </span>
          {state && (
            <span aria-hidden="true" className="px-1.5">
              ·
            </span>
          )}
          <span className="truncate font-mono" title={source}>
            {place}
          </span>
        </p>
      </div>
      {canInstall && (
        <Button
          disabled={install.isPending}
          onClick={() => install.mutate([{ source, commit, names: [name] }])}
          size="sm"
          variant="outline"
        >
          {install.isPending && <Spinner />}
          {status === "updateWaiting" ? "Update" : "Install"}
        </Button>
      )}
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button
              aria-label={`Options for ${name}`}
              className="text-muted-foreground"
              size="icon-sm"
              variant="ghost"
            />
          }
        >
          <Ellipsis />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-44">
          <DropdownMenuItem
            disabled={canInstall || update.isPending}
            onClick={() => update.mutate({ source, commit })}
          >
            <RotateCw />
            Get the latest
          </DropdownMenuItem>
          <DropdownMenuItem
            onClick={() => openLink(describeRepository(source).page)}
          >
            <ArrowUpRight />
            Open repository
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            onClick={() => setRemoving(true)}
            variant="destructive"
          >
            <Trash2 />
            Remove
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <RemoveSkillDialog
        onOpenChange={setRemoving}
        open={isRemoving}
        skill={skill}
      />
    </li>
  )
}
