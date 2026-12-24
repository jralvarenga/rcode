import { Button } from "@repo/ui/components/button"
import { Skeleton } from "@repo/ui/components/skeleton"
import { useQueryClient } from "@tanstack/react-query"
import { type ReactNode, useMemo, useState } from "react"

import { DeleteArchivedDialog } from "@/components/settings/storage/delete-archived-dialog"
import { useChatActions } from "@/hooks/chat/use-chat-actions"
import {
  refreshStorage,
  type StorageTarget,
  useClearStorage,
  useStorageUsage,
} from "@/hooks/storage/use-storage-usage"
import { listArchived } from "@/lib/chat/list"
import { useChatStore } from "@/lib/chat/store"
import { formatBytes } from "@/lib/storage/disk"

/** What rcode keeps in its data folder, row by row, and what can go. */
export function StorageItems() {
  const queryClient = useQueryClient()
  const usage = useStorageUsage()
  const clear = useClearStorage()
  const { remove } = useChatActions()
  const chats = useChatStore((state) => state.chats)
  const saved = useChatStore((state) => state.saved)
  const isListed = useChatStore((state) => state.isListed)
  const archived = useMemo(
    () => listArchived({ ...saved, ...chats }),
    [saved, chats]
  )
  const [isConfirming, setConfirming] = useState(false)
  const [isDeleting, setDeleting] = useState(false)
  const data = usage.data

  async function deleteArchived() {
    setDeleting(true)
    try {
      for (const { id } of archived) await remove(id)
    } finally {
      setDeleting(false)
      refreshStorage(queryClient)
    }
  }

  const clearing = clear.isPending ? clear.variables : undefined
  const clearButton = (target: StorageTarget, label: string, busy: string) => (
    <Button
      disabled={
        clear.isPending || (target === "history" && !data?.reclaimableBytes)
      }
      onClick={() => clear.mutate(target)}
      size="sm"
      variant="outline"
    >
      {clearing === target ? busy : label}
    </Button>
  )

  const total = data
    ? data.historyBytes +
      data.attachmentBytes +
      data.chatFolderBytes +
      data.cacheBytes
    : undefined

  return (
    <section className="flex flex-col gap-4">
      <header className="flex items-baseline justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h3 className="text-base font-medium">What rcode keeps</h3>
          <p className="text-muted-foreground">
            Your projects’ own files are never touched here.
          </p>
        </div>
        {total !== undefined && (
          <span className="shrink-0 font-mono text-sm tabular-nums">
            {formatBytes(total)}
          </span>
        )}
      </header>
      {!data || !isListed ? (
        usage.isError ? (
          <div className="flex items-center justify-between gap-3">
            <p className="text-muted-foreground" role="status">
              Couldn’t read what rcode keeps.
            </p>
            <Button
              onClick={() => void usage.refetch()}
              size="sm"
              variant="ghost"
            >
              Retry
            </Button>
          </div>
        ) : (
          <Skeleton className="h-48 rounded-xl" />
        )
      ) : (
        <ul className="divide-y">
          <Row
            action={
              <Button
                disabled={!archived.length || isDeleting}
                onClick={() => setConfirming(true)}
                size="sm"
                variant="outline"
              >
                {isDeleting ? "Deleting…" : "Delete all"}
              </Button>
            }
            detail={
              archived.length
                ? `${archived.length} archived ${archived.length === 1 ? "chat" : "chats"}. Deleting one also deletes its attachments and folder.`
                : "No archived chats."
            }
            title="Archived chats"
          />
          <Row
            action={clearButton("history", "Compact", "Compacting…")}
            detail={
              data.reclaimableBytes
                ? `Every message, on this computer. ${formatBytes(data.reclaimableBytes)} is left over from deleted chats.`
                : "Every message, on this computer."
            }
            size={data.historyBytes}
            title="Chat history"
          />
          <Row
            detail="Files added to messages. They go with their chat."
            size={data.attachmentBytes}
            title="Attachments"
          />
          <Row
            detail="Where agents work in chats without a project. They go with their chat."
            size={data.chatFolderBytes}
            title="Chat folders"
          />
          <Row
            action={clearButton("caches", "Clear", "Clearing…")}
            detail="Context maps and the model price list. rcode makes them again."
            size={data.cacheBytes}
            title="Caches"
          />
        </ul>
      )}
      {clear.error && (
        <p className="text-destructive" role="alert">
          {clear.error.message}
        </p>
      )}
      <DeleteArchivedDialog
        count={archived.length}
        onConfirm={() => void deleteArchived()}
        onOpenChange={setConfirming}
        open={isConfirming}
      />
    </section>
  )
}

interface RowProps {
  title: string
  detail: string
  size?: number
  action?: ReactNode
}

function Row({ title, detail, size, action }: RowProps) {
  return (
    <li className="flex min-h-16 items-center gap-4 py-3">
      <div className="min-w-0 flex-1">
        <p className="flex items-baseline gap-2 font-medium">
          {title}
          {size !== undefined && (
            <span className="font-mono text-sm font-normal text-muted-foreground tabular-nums">
              {formatBytes(size)}
            </span>
          )}
        </p>
        <p className="text-muted-foreground">{detail}</p>
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </li>
  )
}
