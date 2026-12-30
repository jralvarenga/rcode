import { Button } from "@repo/ui/components/button"
import {
  Command,
  CommandEmpty,
  CommandInput,
  CommandItem,
  CommandList,
} from "@repo/ui/components/command"
import { Kbd } from "@repo/ui/components/kbd"
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@repo/ui/components/popover"
import { cn } from "@repo/ui/lib/utils"
import {
  Bookmark,
  FileText,
  MessageSquareText,
  Paperclip,
  X,
} from "lucide-react"
import { type KeyboardEvent, useState } from "react"

import { useShortcutLabel } from "@/hooks/shortcuts/use-shortcut"
import { matchesStash, stashLines, stashSnippet } from "@/lib/stash/entries"
import {
  closeStashMenu,
  deleteStash,
  openStashMenu,
  restoreStash,
  useStash,
} from "@/lib/stash/stash"
import { formatRelativeTime } from "@/lib/utils"
import type { StashEntry } from "@/models/stash"

interface Props {
  chatId: string
  className?: string
  /** Puts the cursor back in the composer once an entry is in it. */
  onRestored: () => void
}

/**
 * The prompts put aside with ⌘S, beside the composer's other controls. It
 * only shows while something is stashed, or ⌘S asked for it (FR-CH-1).
 */
export function StashMenu({ chatId, className, onRestored }: Props) {
  const entries = useStash((state) => state.entries)
  const isOpen = useStash((state) => state.menuFor === chatId)
  const shortcut = useShortcutLabel("chat.stash")
  if (!entries.length && !isOpen) return null

  return (
    <Popover
      onOpenChange={(open) => {
        if (open) openStashMenu(chatId)
        else closeStashMenu()
      }}
      open={isOpen}
    >
      <PopoverTrigger
        aria-label={`Stashed prompts: ${entries.length}`}
        render={<Button className={className} size="sm" variant="ghost" />}
      >
        <Bookmark aria-hidden="true" className="size-3" />
        <span className="tabular-nums" key={entries.length}>
          {entries.length}
        </span>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        className="w-[min(26rem,calc(100vw-2rem))] gap-0 p-0"
        side="top"
      >
        <StashList
          entries={entries}
          onRestore={(id) =>
            void restoreStash(chatId, id).then((done) => {
              if (done) onRestored()
            })
          }
          shortcut={shortcut}
        />
      </PopoverContent>
    </Popover>
  )
}

function StashList({
  entries,
  shortcut,
  onRestore,
}: {
  entries: StashEntry[]
  shortcut: string | undefined
  onRestore: (id: string) => void
}) {
  const [query, setQuery] = useState("")
  const [moved, setMoved] = useState<string>()
  const shown = entries.filter((entry) => matchesStash(entry, query))
  const highlighted =
    shown.find(({ id }) => id === moved) ?? (shown[0] as StashEntry | undefined)

  /** ⌘⌫ deletes the highlighted one, and the next one takes its place. */
  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>): void {
    if (!highlighted || event.key !== "Backspace") return
    if (!(event.metaKey || event.ctrlKey) || event.shiftKey || event.altKey) {
      return
    }
    event.preventDefault()
    remove(highlighted.id)
  }

  function remove(id: string): void {
    const index = shown.findIndex((entry) => entry.id === id)
    setMoved((shown[index + 1] ?? shown[index - 1])?.id)
    deleteStash(id)
  }

  return (
    <Command
      className="rounded-none!"
      filter={false}
      onKeyDown={handleKeyDown}
      onQueryChange={(next) => {
        setQuery(next)
        setMoved(undefined)
      }}
      onValueChange={(value, { reason }) => {
        if (reason === "list-navigation" || reason === "item-hover") {
          setMoved(value ?? undefined)
        }
      }}
      query={query}
      value={highlighted?.id ?? null}
    >
      {entries.length > 0 && (
        <CommandInput className="h-10" placeholder="Search the stash" />
      )}
      <CommandList className="max-h-64 px-1 pb-1">
        {shown.map((entry) => (
          <StashRow
            entry={entry}
            key={entry.id}
            onDelete={() => remove(entry.id)}
            onRestore={() => onRestore(entry.id)}
          />
        ))}
        <CommandEmpty className="px-6 text-muted-foreground not-data-empty:hidden">
          {entries.length ? (
            "No stashed prompt has those words."
          ) : (
            <span className="flex flex-col items-center gap-1">
              <span className="text-foreground">Nothing stashed yet</span>
              <span>
                {shortcut ? (
                  <>
                    Press <Kbd>{shortcut}</Kbd> with a prompt in the composer to
                    put it aside.
                  </>
                ) : (
                  "Stash a prompt from the composer to put it aside."
                )}
              </span>
            </span>
          )}
        </CommandEmpty>
      </CommandList>
      {highlighted && <StashPreview entry={highlighted} />}
      {entries.length > 0 && (
        <div className="flex h-8 shrink-0 items-center gap-3 border-t border-border/60 px-3 text-xs text-muted-foreground">
          <span>
            <Kbd>↵</Kbd> Restore
          </span>
          <span>
            <Kbd>⌘⌫</Kbd> Delete
          </span>
          <span className="ml-auto tabular-nums">{entries.length} of 100</span>
        </div>
      )}
    </Command>
  )
}

function StashRow({
  entry,
  onRestore,
  onDelete,
}: {
  entry: StashEntry
  onRestore: () => void
  onDelete: () => void
}) {
  const files = entry.attachments.length
  const comments = entry.lineComments?.length ?? 0
  return (
    <CommandItem
      className="h-9 gap-2.5 px-2.5"
      onSelect={onRestore}
      value={entry.id}
    >
      <FileText aria-hidden="true" className="size-4 text-muted-foreground" />
      <span className="min-w-0 flex-1 truncate">{stashSnippet(entry)}</span>
      <span className="flex shrink-0 items-center gap-2 text-xs text-muted-foreground">
        {files > 0 && (
          <span className="flex items-center gap-0.5 tabular-nums">
            <Paperclip aria-hidden="true" className="size-3" />
            {files}
            <span className="sr-only">{files === 1 ? " file" : " files"}</span>
          </span>
        )}
        {comments > 0 && (
          <span className="flex items-center gap-0.5 tabular-nums">
            <MessageSquareText aria-hidden="true" className="size-3" />
            {comments}
            <span className="sr-only">
              {comments === 1 ? " line comment" : " line comments"}
            </span>
          </span>
        )}
        <time
          className="w-8 text-right tabular-nums group-data-highlighted/command-item:hidden"
          dateTime={new Date(entry.createdAt).toISOString()}
        >
          {formatRelativeTime(new Date(entry.createdAt))}
        </time>
        <Button
          aria-label="Delete stashed prompt"
          className={cn(
            "hidden size-6 text-muted-foreground hover:text-foreground",
            "group-data-highlighted/command-item:inline-flex"
          )}
          onClick={(event) => {
            event.stopPropagation()
            onDelete()
          }}
          onPointerDown={(event) => event.stopPropagation()}
          size="icon-xs"
          variant="ghost"
        >
          <X />
        </Button>
      </span>
    </CommandItem>
  )
}

/** The whole text of the highlighted entry, and what goes with it. */
function StashPreview({ entry }: { entry: StashEntry }) {
  const text = stashLines(entry)
  const names = [
    ...entry.attachments.map(({ name }) => name),
    ...(entry.lineComments ?? []).map(({ label }) => label),
  ]
  return (
    <div className="flex shrink-0 flex-col gap-1.5 border-t border-border/60 px-3 py-2.5">
      {text && (
        <p className="line-clamp-5 text-xs leading-5 wrap-break-word whitespace-pre-wrap text-foreground/80">
          {text}
        </p>
      )}
      {names.length > 0 && (
        <p className="truncate text-xs text-muted-foreground">
          {names.join(" · ")}
        </p>
      )}
    </div>
  )
}
