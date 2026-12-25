import { Button } from "@repo/ui/components/button"
import { isTauri } from "@tauri-apps/api/core"

import { useChatStorage } from "@/hooks/chat/use-chat-storage"

const number = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 })
const units = ["B", "KiB", "MiB", "GiB", "TiB"]

function size(bytes: number) {
  const index = Math.min(
    units.length - 1,
    Math.floor(Math.log2(Math.max(1, bytes)) / 10)
  )
  return `${number.format(bytes / 1024 ** index)} ${units[index]}`
}

export function ChatStorage({ chatId }: { chatId: string }) {
  const storage = useChatStorage(chatId)
  const data = storage.data

  return (
    <section aria-label="Storage" className="border-t px-2 py-3">
      <div className="flex items-baseline justify-between gap-2">
        <h2 className="text-sm font-medium">Storage</h2>
        {data && (
          <span className="font-mono text-xs tabular-nums">
            {size(data.historyBytes + data.draftBytes + data.attachmentBytes)}{" "}
            on disk
          </span>
        )}
      </div>
      {data && (
        <dl className="mt-2 grid grid-cols-[1fr_auto] gap-x-2 gap-y-1 text-xs">
          <dt className="text-muted-foreground">Chat history</dt>
          <dd className="text-right font-mono tabular-nums">
            {size(data.historyBytes)}
          </dd>
          <dt className="text-muted-foreground">Draft</dt>
          <dd className="text-right font-mono tabular-nums">
            {size(data.draftBytes)}
          </dd>
          <dt className="text-muted-foreground">Attachments</dt>
          <dd className="text-right font-mono tabular-nums">
            {size(data.attachmentBytes)}
          </dd>
        </dl>
      )}
      {storage.isError ? (
        <div className="mt-1 flex items-center justify-between gap-2">
          <p className="text-xs text-muted-foreground" role="status">
            Sizes aren’t available right now.
          </p>
          <Button
            size="xs"
            variant="ghost"
            onClick={() => void storage.refetch()}
          >
            Retry
          </Button>
        </div>
      ) : (
        !data && (
          <p className="mt-1 text-xs text-muted-foreground" role="status">
            {isTauri()
              ? "Reading chat storage…"
              : "Available in the desktop app."}
          </p>
        )
      )}
    </section>
  )
}
