import { Button } from "@repo/ui/components/button"
import { Skeleton } from "@repo/ui/components/skeleton"
import { isTauri } from "@tauri-apps/api/core"
import { Plus } from "lucide-react"
import { useState } from "react"

import { LoadFailed } from "@/components/load-failed"
import { AgentServers } from "@/components/settings/mcp/agent-servers"
import { OwnServerRow } from "@/components/settings/mcp/own-server-row"
import {
  ServerDialog,
  type ServerDialogState,
} from "@/components/settings/mcp/server-dialog"
import { useMcpServers } from "@/hooks/mcp/use-mcp-servers"

/** The MCP servers every agent gets, and those each has already (FR-AG-6). */
export function McpPage() {
  const { data, isError, refetch } = useMcpServers()
  const [dialog, setDialog] = useState<ServerDialogState>()

  if (!isTauri()) {
    return (
      <p className="rounded-xl border border-dashed px-4 py-8 text-center text-sm text-muted-foreground">
        MCP servers only work in the desktop app.
      </p>
    )
  }
  if (!data) {
    return isError ? (
      <LoadFailed refetch={refetch} title="Couldn’t read your MCP servers">
        Your MCP servers aren’t available right now, and chats start without
        them.
      </LoadFailed>
    ) : (
      <Skeleton className="h-16 max-w-2xl rounded-xl" />
    )
  }
  return (
    <div className="flex max-w-2xl flex-col gap-10">
      <section className="flex flex-col gap-3">
        <header className="flex items-start gap-4">
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <h3 className="text-base font-medium">For every agent</h3>
            <p className="text-muted-foreground">
              A change reaches a chat with its next message.
            </p>
          </div>
          <Button onClick={() => setDialog({ mode: "add" })} size="sm">
            <Plus />
            Add server
          </Button>
        </header>
        {data.servers.length ? (
          <ul className="divide-y">
            {data.servers.map((own) => (
              <OwnServerRow
                key={own.name}
                onEdit={() =>
                  setDialog({
                    mode: "edit",
                    name: own.name,
                    server: own.server,
                  })
                }
                own={own}
              />
            ))}
          </ul>
        ) : (
          <p className="rounded-xl border border-dashed px-4 py-8 text-center text-sm text-muted-foreground">
            No servers yet. Add one, or start from one your agents already have.
          </p>
        )}
      </section>
      <AgentServers
        onAdd={(from) => setDialog({ mode: "import", from })}
        saved={data}
      />
      {dialog && (
        <ServerDialog onClose={() => setDialog(undefined)} state={dialog} />
      )}
    </div>
  )
}
