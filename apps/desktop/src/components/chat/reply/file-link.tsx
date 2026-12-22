import { Button } from "@repo/ui/components/button"
import {
  HoverCard,
  HoverCardContent,
  HoverCardTrigger,
} from "@repo/ui/components/hover-card"
import { useMutation } from "@tanstack/react-query"
import { FileText } from "lucide-react"

import { useWorkspace } from "@/contexts/chat/workspace-context"
import { showFile } from "@/lib/agents/session"
import { folderName, relativePath } from "@/lib/chat/workspaces"
import { otherFolders } from "@/lib/projects/projects"
import { useProjectStore } from "@/lib/projects/store"

interface Props {
  path: string
  line: number | undefined
}

/** A file an agent points to. It shows where the file is, but never runs it. */
export function FileLink({ path, line }: Props) {
  const workspace = useWorkspace()
  const showing = useMutation({
    mutationFn: async () => {
      if (!workspace) return
      const { chatId, folder, base } = workspace
      const isAbsolute = /^(?:[\\/]|[a-z]:)/i.test(path)
      const file = base && !isAbsolute ? `${base}/${path}` : path
      const { projects } = useProjectStore.getState()
      await showFile(chatId, folder, otherFolders(projects, folder), file)
    },
  })
  const name = folderName(path)

  return (
    <>
      <HoverCard closeDelay={100} delay={10}>
        <HoverCardTrigger
          render={
            <Button
              className="mx-0.5 h-5 max-w-64 gap-1 px-1.5 align-[0.1em] font-normal"
              onClick={() => showing.mutate()}
              size="xs"
              variant="secondary"
            />
          }
        >
          <FileText aria-hidden="true" className="text-muted-foreground" />
          <span className="truncate">{line ? `${name}:${line}` : name}</span>
        </HoverCardTrigger>
        <HoverCardContent
          align="start"
          // A paragraph can't hold it.
          container={document.body}
          className="flex w-72 flex-col gap-1"
          side="top"
        >
          <span className="font-medium wrap-anywhere">
            {relativePath(path, workspace?.folder)}
          </span>
          <span className="text-xs text-muted-foreground">
            Click to show it in its folder
          </span>
        </HoverCardContent>
      </HoverCard>
      {showing.error && (
        <span className="text-sm text-destructive" role="alert">
          {" "}
          ({showing.error.message})
        </span>
      )}
    </>
  )
}
