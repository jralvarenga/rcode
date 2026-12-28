import { Button } from "@repo/ui/components/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@repo/ui/components/dialog"
import { Input } from "@repo/ui/components/input"
import { Spinner } from "@repo/ui/components/spinner"
import { Textarea } from "@repo/ui/components/textarea"
import { ToggleGroup, ToggleGroupItem } from "@repo/ui/components/toggle-group"
import { type FormEvent, useState } from "react"

import { ClientFields } from "@/components/settings/mcp/client-fields"
import { FieldRows } from "@/components/settings/mcp/field-rows"
import { FormField } from "@/components/settings/mcp/form-field"
import { useSaveMcpServer } from "@/hooks/mcp/use-mcp-servers"
import {
  type ServerDraft,
  suggestName,
  toDraft,
  toServer,
} from "@/lib/mcp/draft"
import type { AgentMcpServer } from "@/lib/mcp/found"
import type { McpServer } from "@/models/mcp"

export type ServerDialogState =
  | { mode: "add" }
  | { mode: "edit"; name: string; server: McpServer }
  /** Copies one an agent has on its own. */
  | { mode: "import"; from: AgentMcpServer }

interface Props {
  state: ServerDialogState
  onClose: () => void
}

const kinds = [
  { type: "http", label: "Address" },
  { type: "stdio", label: "Command" },
] as const

function start(state: ServerDialogState): ServerDraft {
  if (state.mode === "add") return toDraft()
  if (state.mode === "edit") return toDraft(state.name, state.server)
  return toDraft(suggestName(state.from.name), state.from.server ?? undefined)
}

/** Adds, edits or copies an MCP server that every agent gets. */
export function ServerDialog({ state, onClose }: Props) {
  const [draft, setDraft] = useState(() => start(state))
  const save = useSaveMcpServer()
  const from = state.mode === "import" ? state.from : undefined
  const before = state.mode === "edit" ? state.server : from?.server
  const toEnter = from?.valuesToEnter ?? []
  const isEdit = state.mode === "edit"
  const isReady = Boolean(
    draft.name.trim() &&
      (draft.type === "http" ? draft.url : draft.command).trim()
  )

  function change(patch: Partial<ServerDraft>): void {
    setDraft((current) => ({ ...current, ...patch }))
  }

  function submit(event: FormEvent): void {
    event.preventDefault()
    if (!isReady || save.isPending) return
    const input = {
      name: draft.name.trim(),
      server: toServer(draft, before ?? undefined),
      isNew: !isEdit,
    }
    save.mutate(input, { onSuccess: onClose })
  }

  return (
    <Dialog onOpenChange={(open) => !open && onClose()} open>
      <DialogContent className="flex max-h-[calc(100svh-4rem)] flex-col gap-0 p-0 sm:max-w-xl">
        <header className="flex flex-col gap-1 px-6 pt-6 pb-4">
          <DialogTitle className="pr-8 wrap-anywhere">
            {isEdit
              ? `Edit ${state.name}`
              : from
                ? `Add ${from.name} to rcode`
                : "Add an MCP server"}
          </DialogTitle>
          <DialogDescription>
            {from
              ? "Every agent gets this copy from rcode. The agent’s own config stays as it is."
              : "Every agent gets it from rcode. Nothing is written to their own config."}
          </DialogDescription>
        </header>
        <form
          className="flex min-h-0 flex-1 flex-col"
          noValidate
          onSubmit={submit}
        >
          <div className="flex min-h-0 flex-1 scroll-fade flex-col gap-5 overflow-y-auto overscroll-contain px-6 pt-1 pb-6">
            {state.mode === "add" && (
              <ToggleGroup
                aria-label="How agents reach it"
                className="rounded-lg bg-muted/50 p-1"
                deselectable={false}
                onValueChange={([value]) => {
                  const kind = kinds.find(({ type }) => type === value)
                  if (kind) change({ type: kind.type })
                }}
                size="sm"
                spacing={1}
                value={[draft.type]}
              >
                {kinds.map(({ type, label }) => (
                  <ToggleGroupItem
                    className="font-normal text-muted-foreground hover:bg-foreground/5 aria-pressed:bg-foreground/10 aria-pressed:text-foreground"
                    key={type}
                    value={type}
                  >
                    {label}
                  </ToggleGroupItem>
                ))}
              </ToggleGroup>
            )}
            {!isEdit && (
              <FormField
                detail="Lowercase letters, digits, - and _. Agents name its tools after it."
                label="Name"
              >
                {(ids) => (
                  <Input
                    {...ids}
                    autoComplete="off"
                    onChange={({ target }) => change({ name: target.value })}
                    placeholder="linear"
                    spellCheck={false}
                    value={draft.name}
                  />
                )}
              </FormField>
            )}
            {draft.type === "http" ? (
              <>
                <FormField label="Address">
                  {(ids) => (
                    <Input
                      {...ids}
                      autoComplete="off"
                      className="font-mono md:text-xs"
                      inputMode="url"
                      onChange={({ target }) => change({ url: target.value })}
                      placeholder="https://mcp.example.com/mcp"
                      spellCheck={false}
                      value={draft.url}
                    />
                  )}
                </FormField>
                <FieldRows
                  fields={draft.headers}
                  kind="header"
                  onChange={(headers) => change({ headers })}
                  toEnter={toEnter}
                />
                <ClientFields draft={draft} onChange={change} />
              </>
            ) : (
              <>
                <FormField label="Command">
                  {(ids) => (
                    <Input
                      {...ids}
                      autoComplete="off"
                      className="font-mono md:text-xs"
                      onChange={({ target }) =>
                        change({ command: target.value })
                      }
                      placeholder="npx"
                      spellCheck={false}
                      value={draft.command}
                    />
                  )}
                </FormField>
                <FormField
                  detail="One per line. Put keys in a variable below, since anyone using this computer can read the arguments of a command."
                  label="Arguments"
                >
                  {(ids) => (
                    <Textarea
                      {...ids}
                      className="max-h-40 min-h-20 font-mono md:text-xs"
                      onChange={({ target }) => change({ args: target.value })}
                      placeholder={"-y\n@example/mcp-server"}
                      spellCheck={false}
                      value={draft.args}
                    />
                  )}
                </FormField>
                <FieldRows
                  fields={draft.env}
                  kind="variable"
                  onChange={(env) => change({ env })}
                  toEnter={toEnter}
                />
              </>
            )}
            {from && from.dropped.length > 0 && (
              <p className="text-xs text-muted-foreground">
                rcode doesn’t copy these settings:{" "}
                <span className="font-mono">{from.dropped.join(", ")}</span>
              </p>
            )}
          </div>
          <footer className="flex shrink-0 justify-end gap-2 border-t px-6 py-3">
            <Button onClick={onClose} type="button" variant="ghost">
              Cancel
            </Button>
            <Button disabled={!isReady || save.isPending} type="submit">
              {save.isPending && <Spinner />}
              {isEdit ? "Save" : "Add server"}
            </Button>
          </footer>
        </form>
      </DialogContent>
    </Dialog>
  )
}
