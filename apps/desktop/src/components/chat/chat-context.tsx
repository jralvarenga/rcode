import { Button } from "@repo/ui/components/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@repo/ui/components/dropdown-menu"
import { cn } from "@repo/ui/lib/utils"
import { ChevronDown, Laptop } from "lucide-react"
import { useMemo, useState } from "react"

import { BranchPicker } from "@/components/chat/branch-picker"
import { WorkspacePicker } from "@/components/chat/workspace-picker"
import { projects } from "@/lib/chat/options"
import type { Workspace } from "@/lib/chat/workspaces"

const triggerClass = "h-7 min-w-0 gap-1 px-2 font-normal text-muted-foreground"

interface Props {
  /** Fades out in place, below a composer that has left for the bottom. */
  hidden: boolean
}

/** Shows the placeholder workspace, branch, and machine for a new conversation. */
export function ChatContext({ hidden }: Props) {
  const [workspace, setWorkspace] = useState<Workspace>({
    kind: "project",
    name: projects[0].name,
  })
  // Stays on the last project while a docs vault is chosen.
  const [project, setProject] = useState<(typeof projects)[number]>(projects[0])
  const [branch, setBranch] = useState<string>(projects[0].branches[0])
  const [createdBranches, setCreatedBranches] = useState<
    Record<string, string[]>
  >({})
  const [machineOpen, setMachineOpen] = useState(false)

  const branches = useMemo(() => {
    const extra = createdBranches[project.name] ?? []
    return extra.length > 0 ? [...extra, ...project.branches] : project.branches
  }, [createdBranches, project])

  /** Resets the branch when switching to another project. */
  function chooseWorkspace(next: Workspace): void {
    setWorkspace(next)
    const nextProject = projects.find(({ name }) => name === next.name)
    if (next.kind !== "project" || !nextProject || nextProject === project) {
      return
    }
    setProject(nextProject)
    setBranch(createdBranches[nextProject.name]?.[0] ?? nextProject.branches[0])
  }

  /** Adds a placeholder branch to the current project and selects it. */
  function createBranch(name: string): void {
    setCreatedBranches((current) => {
      const existing = current[project.name] ?? []
      if (
        existing.includes(name) ||
        (project.branches as readonly string[]).includes(name)
      ) {
        return current
      }
      return { ...current, [project.name]: [name, ...existing] }
    })
    setBranch(name)
  }

  return (
    <div
      className={cn(
        "flex min-w-0 items-center gap-0.5 transition-[opacity,visibility] duration-150 motion-reduce:transition-none",
        hidden && "invisible opacity-0"
      )}
      inert={hidden}
    >
      <WorkspacePicker
        onChange={chooseWorkspace}
        triggerClassName={triggerClass}
        value={workspace}
      />
      {workspace.kind === "project" && (
        <BranchPicker
          branches={branches}
          onChange={setBranch}
          onCreate={createBranch}
          triggerClassName={triggerClass}
          value={branch}
        />
      )}
      <DropdownMenu open={machineOpen} onOpenChange={setMachineOpen}>
        <DropdownMenuTrigger
          aria-label="Machine: This Mac"
          render={
            <Button
              className={`${triggerClass} shrink-0`}
              size="sm"
              variant="ghost"
            />
          }
        >
          <Laptop className="size-3.5" />
          This Mac
          <ChevronDown className="size-3" />
        </DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuRadioGroup
            value="local"
            onValueChange={() => setMachineOpen(false)}
          >
            <DropdownMenuRadioItem value="local">
              This Mac
            </DropdownMenuRadioItem>
            <DropdownMenuRadioItem value="remote" disabled>
              Remote
            </DropdownMenuRadioItem>
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
}
