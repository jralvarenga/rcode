import type { CodeViewItem } from "@pierre/diffs"
import type { CodeViewHandle } from "@pierre/diffs/react"
import { Button } from "@repo/ui/components/button"
import { Input } from "@repo/ui/components/input"
import { useMutation, useQuery } from "@tanstack/react-query"
import { ArrowLeft, FileText, FolderOpen, Search, X } from "lucide-react"
import { useDeferredValue, useEffect, useMemo, useRef, useState } from "react"

import {
  CommentedCode,
  type Notes,
} from "@/components/line-comments/commented-code"
import { LoadFailed } from "@/components/load-failed"
import {
  searchWorkspaceFiles,
  useWorkspaceFiles,
} from "@/hooks/chat/use-workspace-files"
import { useResolvedTheme } from "@/hooks/use-resolved-theme"
import { readTextFile, showFile } from "@/lib/agents/session"
import { useChatStore } from "@/lib/chat/store"
import { useWorkspacePanel } from "@/lib/chat/workspace-panel"
import { folderName } from "@/lib/chat/workspaces"
import { versionOf } from "@/lib/line-comments/version"
import { whileFocused } from "@/lib/on-screen"
import { otherFolders } from "@/lib/projects/projects"
import { useProjectStore } from "@/lib/projects/store"
import { folderChatOf } from "@/lib/side-chats/context"

interface Props {
  chatId: string
  /** Where the chat's agent works. Missing until it has a place. */
  folder: string | undefined
  /** The file, or nothing to look for one. */
  file: { path: string; line?: number } | undefined
  onClose: () => void
}

/**
 * A file of the chat's folders, to read and comment on beside the chat.
 * Without one, it lists them.
 */
export default function WorkspaceFile({
  chatId,
  folder,
  file,
  onClose,
}: Props) {
  const openFile = useWorkspacePanel((state) => state.openFile)
  const projects = useProjectStore((state) => state.projects)
  const others = otherFolders(projects, folder)
  // A side chat without a project works in its chat's folder.
  const folderChatId = useChatStore(({ chats }) => {
    const chat = chats[chatId]
    return chat ? folderChatOf(chat) : chatId
  })
  const showing = useMutation({
    mutationFn: async () => {
      if (file) await showFile(folderChatId, folder, others, file.path)
    },
    meta: { errorTitle: "Couldn’t show the file" },
  })

  return (
    <section
      aria-label={file ? folderName(file.path) : "Files"}
      className="flex min-h-0 min-w-0 flex-1 flex-col"
    >
      <header className="flex shrink-0 items-center gap-2 border-b px-2 py-2">
        {file && (
          <Button
            aria-label="All files"
            onClick={() => openFile(chatId)}
            size="icon-xs"
            variant="ghost"
          >
            <ArrowLeft />
          </Button>
        )}
        <h1
          className="min-w-0 flex-1 truncate pl-1 text-sm font-medium"
          title={file?.path}
        >
          {file ? folderName(file.path) : "Files"}
        </h1>
        {file && (
          <Button
            aria-label="Show in its folder"
            disabled={showing.isPending}
            onClick={() => showing.mutate()}
            size="icon-xs"
            title="Show in its folder"
            variant="ghost"
          >
            <FolderOpen />
          </Button>
        )}
        <Button
          aria-label="Close files"
          onClick={onClose}
          size="icon-xs"
          variant="ghost"
        >
          <X />
        </Button>
      </header>
      {file ? (
        <FileContents
          chatId={chatId}
          file={file}
          folder={folder}
          folderChatId={folderChatId}
          key={file.path}
          others={others}
        />
      ) : (
        <FileList
          folder={folder}
          onOpen={(path) => openFile(chatId, { path })}
        />
      )}
    </section>
  )
}

interface ContentsProps {
  chatId: string
  /** The chat whose own folder it reads in without a project. */
  folderChatId: string
  folder: string | undefined
  others: string[]
  file: { path: string; line?: number }
}

function FileContents({
  chatId,
  folderChatId,
  folder,
  others,
  file,
}: ContentsProps) {
  const { path, line } = file
  const theme = useResolvedTheme()
  const viewer = useRef<CodeViewHandle<Notes, undefined>>(null)
  const read = useQuery({
    queryKey: ["text-file", folderChatId, folder, others, path],
    queryFn: () => readTextFile(folderChatId, folder, others, path),
    // Its agent can be changing it right now.
    refetchInterval: whileFocused(5000),
    refetchOnWindowFocus: "always",
    retry: false,
    meta: { errorTitle: `Couldn’t open ${folderName(path)}` },
  })
  const { data } = read
  const items = useMemo<CodeViewItem<Notes>[]>(
    () =>
      data
        ? [
            {
              id: data.path,
              type: "file",
              file: { name: data.path, contents: data.text },
              version: versionOf(data.text),
            },
          ]
        : [],
    [data]
  )
  const id = data?.path

  // The view needs a frame to lay its lines out.
  useEffect(() => {
    if (!id || !line) return
    const frame = requestAnimationFrame(() =>
      viewer.current?.scrollTo({
        type: "line",
        id,
        lineNumber: line,
        align: "center",
      })
    )
    return () => cancelAnimationFrame(frame)
  }, [id, line])

  if (!data) {
    return read.isError ? (
      <LoadFailed
        className="p-4"
        refetch={read.refetch}
        title={`Couldn’t open ${folderName(path)}`}
      >
        Only text files up to 2 MB in the chat’s folders open here.
      </LoadFailed>
    ) : (
      <p className="p-4 text-sm text-muted-foreground" role="status">
        Reading the file…
      </p>
    )
  }
  return (
    <div className="min-h-0 flex-1">
      <CommentedCode
        chatId={chatId}
        items={items}
        options={{
          theme: { light: "pierre-light", dark: "pierre-dark" },
          themeType: theme,
          overflow: "wrap",
          stickyHeaders: true,
        }}
        place="file"
        ref={viewer}
      />
    </div>
  )
}

function FileList({
  folder,
  onOpen,
}: {
  folder: string | undefined
  onOpen: (path: string) => void
}) {
  const [filter, setFilter] = useState("")
  const query = useDeferredValue(filter)
  const { data, isLoading } = useWorkspaceFiles(folder, true)
  const found = useMemo(
    () =>
      searchWorkspaceFiles(
        (data ?? []).filter((path) => !path.endsWith("/")),
        query
      ),
    [data, query]
  )
  return (
    <>
      <div className="relative shrink-0 p-2">
        <Search
          aria-hidden="true"
          className="pointer-events-none absolute top-1/2 left-4.5 size-3.5 -translate-y-1/2 text-muted-foreground"
        />
        <Input
          aria-label="Find a file"
          autoFocus
          className="h-7 pl-7 text-sm"
          onChange={(event) => setFilter(event.target.value)}
          onKeyDown={(event) => {
            const [first] = found
            if (event.key === "Enter" && first) onOpen(first)
          }}
          placeholder="Find a file"
          value={filter}
        />
      </div>
      <div className="min-h-0 flex-1 scroll-fade overflow-y-auto px-2 pb-3">
        {found.map((path) => {
          const name = folderName(path)
          return (
            <Button
              className="w-full min-w-0 justify-start gap-2 px-2 text-left font-normal"
              key={path}
              onClick={() => onOpen(path)}
              size="sm"
              title={path}
              variant="ghost"
            >
              <FileText className="text-muted-foreground" />
              <span className="shrink-0 truncate">{name}</span>
              <span className="min-w-0 truncate text-xs text-muted-foreground">
                {path.slice(0, -name.length).replace(/\/$/, "")}
              </span>
            </Button>
          )
        })}
        {!found.length && (
          <p className="px-2 py-1 text-sm text-muted-foreground" role="status">
            {isLoading
              ? "Reading the files…"
              : query
                ? "No file matches that."
                : "No files here."}
          </p>
        )}
      </div>
    </>
  )
}
