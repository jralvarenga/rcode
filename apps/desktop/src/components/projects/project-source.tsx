import { Button } from "@repo/ui/components/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@repo/ui/components/dropdown-menu"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@repo/ui/components/input-group"
import {
  ChevronDown,
  FolderGit2,
  FolderOpen,
  FolderPlus,
  type LucideIcon,
} from "lucide-react"
import { AnimatePresence, motion, useReducedMotion } from "motion/react"

import { FolderList } from "@/components/projects/folder-list"
import type {
  ProjectForm,
  ProjectSourceKind,
} from "@/hooks/projects/use-project-form"
import { relativePath } from "@/lib/chat/workspaces"

const sources: Record<
  ProjectSourceKind,
  { title: string; description: string; Icon: LucideIcon }
> = {
  new: {
    title: "New folder",
    description: "Start from nothing",
    Icon: FolderPlus,
  },
  folders: {
    title: "On this computer",
    description: "Choose one or more folders",
    Icon: FolderOpen,
  },
  clone: {
    title: "Git repository",
    description: "Clone it from GitHub or any link",
    Icon: FolderGit2,
  },
}

interface Props {
  form: ProjectForm
}

/** Where the files of a new project come from. */
export function ProjectSource({ form }: Props) {
  const isReduced = useReducedMotion()
  const { source } = form
  const { Icon, title } = sources[source]

  return (
    <div className="flex flex-col">
      <div className="flex h-9 items-center justify-between gap-4">
        <span className="font-medium" id="project-source">
          Workspace
        </span>
        <DropdownMenu>
          <DropdownMenuTrigger
            aria-describedby="project-source"
            render={
              <Button
                className="-mr-2.5 gap-1.5 font-normal text-muted-foreground"
                variant="ghost"
              />
            }
          >
            <Icon aria-hidden="true" />
            {title}
            <ChevronDown aria-hidden="true" className="size-3.5" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-72">
            <DropdownMenuRadioGroup
              onValueChange={(next) => {
                if (next === "new" || next === "folders" || next === "clone") {
                  form.changeSource(next)
                }
              }}
              value={source}
            >
              {Object.entries(sources).map(
                ([id, { Icon, title, description }]) => (
                  <DropdownMenuRadioItem closeOnSelect key={id} value={id}>
                    <Icon className="mt-0.5 self-start text-muted-foreground" />
                    <span className="flex min-w-0 flex-col">
                      {title}
                      <span className="text-xs text-muted-foreground">
                        {description}
                      </span>
                    </span>
                  </DropdownMenuRadioItem>
                )
              )}
            </DropdownMenuRadioGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      <AnimatePresence initial={false}>
        <motion.div
          animate={{
            height: "auto",
            opacity: 1,
            transitionEnd: { overflow: "visible" },
          }}
          exit={{ height: 0, opacity: 0, overflow: "hidden" }}
          initial={{ height: 0, opacity: 0, overflow: "hidden" }}
          key={source}
          transition={{
            duration: isReduced ? 0 : 0.25,
            ease: [0.32, 0.72, 0, 1],
          }}
        >
          <div className="pt-2">
            {source === "folders" && (
              <FolderList
                folders={form.folders}
                onAdd={form.addFolders}
                onRemove={form.removeFolder}
              />
            )}
            {source === "clone" && (
              <InputGroup>
                <InputGroupAddon>
                  <FolderGit2 aria-hidden="true" />
                </InputGroupAddon>
                <InputGroupInput
                  aria-label="Repository"
                  autoCapitalize="off"
                  autoComplete="off"
                  autoCorrect="off"
                  autoFocus
                  onChange={(event) =>
                    form.changeRepository(event.currentTarget.value)
                  }
                  placeholder="owner/repository, or paste a link"
                  spellCheck={false}
                  value={form.repository}
                />
              </InputGroup>
            )}
            {source !== "folders" && (
              <p className="flex min-h-8 items-center gap-1 pt-1 text-muted-foreground">
                <span className="min-w-0 truncate" title={form.destination}>
                  {source === "clone" ? "Clones to " : "Creates "}
                  <span className="font-mono text-xs">
                    {relativePath(form.destination, undefined)}
                  </span>
                </span>
                <Button
                  className="h-auto shrink-0 px-1 font-normal text-foreground"
                  onClick={form.changeParent}
                  size="xs"
                  variant="link"
                >
                  Change
                </Button>
              </p>
            )}
          </div>
        </motion.div>
      </AnimatePresence>
    </div>
  )
}
