import { Button } from "@repo/ui/components/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@repo/ui/components/dropdown-menu"
import { ChevronDown, Laptop } from "lucide-react"
import { useMemo, useState } from "react"

import { BranchPicker } from "@/components/chat/branch-picker"
import { projects } from "@/lib/chat/options"

const triggerClass = "h-7 min-w-0 gap-1 px-2 font-normal text-muted-foreground"

/** Shows the placeholder project, branch, and machine for a new conversation. */
export function ChatContext() {
  const [project, setProject] = useState<(typeof projects)[number]>(projects[0])
  const [branch, setBranch] = useState<string>(projects[0].branches[0])
  const [createdBranches, setCreatedBranches] = useState<
    Record<string, string[]>
  >({})
  const [projectOpen, setProjectOpen] = useState(false)
  const [machineOpen, setMachineOpen] = useState(false)

  const branches = useMemo(() => {
    const extra = createdBranches[project.name] ?? []
    return extra.length > 0 ? [...extra, ...project.branches] : project.branches
  }, [createdBranches, project])

  /** Resets the branch when switching to another project. */
  function chooseProject(name: string): void {
    const next = projects.find((item) => item.name === name)
    setProjectOpen(false)
    if (!next || next === project) return
    setProject(next)
    setBranch(createdBranches[next.name]?.[0] ?? next.branches[0])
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
    <div className="mb-1.5 flex min-w-0 items-center gap-0.5 [view-transition-name:chat-context]">
      <DropdownMenu open={projectOpen} onOpenChange={setProjectOpen}>
        <DropdownMenuTrigger
          aria-label={`Project: ${project.name}`}
          render={<Button className={triggerClass} size="sm" variant="ghost" />}
        >
          {project.name}
          <ChevronDown className="size-3" />
        </DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuRadioGroup
            value={project.name}
            onValueChange={chooseProject}
          >
            {projects.map(({ name }) => (
              <DropdownMenuRadioItem key={name} value={name}>
                {name}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>
      <BranchPicker
        branches={branches}
        onChange={setBranch}
        onCreate={createBranch}
        triggerClassName={triggerClass}
        value={branch}
      />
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
