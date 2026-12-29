import { Button } from "@repo/ui/components/button"
import {
  HoverCard,
  HoverCardContent,
  HoverCardTrigger,
} from "@repo/ui/components/hover-card"
import { useMutation } from "@tanstack/react-query"
import { useMatch } from "@tanstack/react-router"
import { FileText } from "lucide-react"

import { useWorkspace } from "@/contexts/chat/workspace-context"
import { showFile } from "@/lib/agents/session"
import { useWorkspacePanel } from "@/lib/chat/workspace-panel"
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
  // Only a chat's own page has a place beside it for files.
  const isInChat = Boolean(useMatch({ from: "/_chat", shouldThrow: false }))
  const openFile = useWorkspacePanel((state) => state.openFile)
  const isAbsolute = /^(?:[\\/]|[a-z]:)/i.test(path)
  const file =
    workspace?.base && !isAbsolute ? `${workspace.base}/${path}` : path
  const showing = useMutation({
    mutationFn: async () => {
      if (!workspace) return
      const { chatId, folderChatId = chatId, folder } = workspace
      const { projects } = useProjectStore.getState()
      await showFile(folderChatId, folder, otherFolders(projects, folder), file)
    },
    meta: { errorTitle: `Couldn’t show ${folderName(path)}` },
  })

  function open(): void {
    if (isInChat && workspace) openFile(workspace.chatId, { path: file, line })
    else showing.mutate()
  }

  const name = folderName(path)

  return (
    <HoverCard closeDelay={100} delay={10}>
      <HoverCardTrigger
        render={
          <Button
            className="mx-0.5 h-5 max-w-64 gap-1 px-1.5 align-[0.1em] font-normal"
            onClick={open}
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
          {isInChat
            ? "Click to read it here"
            : "Click to show it in its folder"}
        </span>
      </HoverCardContent>
    </HoverCard>
  )
}
