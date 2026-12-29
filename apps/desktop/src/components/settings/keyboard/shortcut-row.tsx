import { Button } from "@repo/ui/components/button"
import { Kbd } from "@repo/ui/components/kbd"
import { cn } from "@repo/ui/lib/utils"
import { RotateCcw, X } from "lucide-react"

import { type Binding, formatBinding } from "@/lib/shortcuts/keys"
import { type Shortcut, shortcutScopes } from "@/lib/shortcuts/registry"
import { platform } from "@/lib/shortcuts/store"

/** Keys another shortcut in the same place has, waiting for a choice. */
export type PendingMove = { binding: Binding; owner: Shortcut }

interface Props {
  shortcut: Shortcut
  bindings: readonly Binding[]
  isChanged: boolean
  isRecording: boolean
  pending: PendingMove | undefined
  onRecord: () => void
  onStopRecording: () => void
  onClear: () => void
  onReset: () => void
  onMove: () => void
  onKeep: () => void
}

/**
 * One shortcut: its name, where it works and its keys. A click records new
 * keys; Clear and Reset show on hover or focus.
 */
export function ShortcutRow({
  shortcut,
  bindings,
  isChanged,
  isRecording,
  pending,
  onRecord,
  onStopRecording,
  onClear,
  onReset,
  onMove,
  onKeep,
}: Props) {
  return (
    <li className="group/shortcut flex flex-col rounded-lg px-3 py-1.5 transition-colors focus-within:bg-muted/50 hover:bg-muted/50">
      <div className="flex min-h-9 items-center gap-3">
        <div className="min-w-0 flex-1">
          <p className="truncate">{shortcut.name}</p>
          <p className="truncate text-sm text-muted-foreground">
            {shortcutScopes[shortcut.scope].label}
            {isChanged ? " · Changed" : null}
          </p>
        </div>
        {isChanged ? (
          <Button
            aria-label={`Reset ${shortcut.name}`}
            className="text-muted-foreground opacity-0 group-focus-within/shortcut:opacity-100 group-hover/shortcut:opacity-100 pointer-coarse:opacity-100"
            onClick={onReset}
            size="icon-sm"
            title="Reset"
            variant="ghost"
          >
            <RotateCcw />
          </Button>
        ) : null}
        {bindings.length > 0 ? (
          <Button
            aria-label={`Clear the keys of ${shortcut.name}`}
            className="text-muted-foreground opacity-0 group-focus-within/shortcut:opacity-100 group-hover/shortcut:opacity-100 pointer-coarse:opacity-100"
            onClick={onClear}
            size="icon-sm"
            title="Clear"
            variant="ghost"
          >
            <X />
          </Button>
        ) : null}
        <Button
          aria-label={
            isRecording
              ? `Press the new keys for ${shortcut.name}, or Escape to stop`
              : `Change the keys of ${shortcut.name}`
          }
          aria-pressed={isRecording}
          className={cn(
            "min-w-28 justify-end gap-1 font-normal",
            isRecording && "ring-3 ring-ring/50"
          )}
          onBlur={isRecording ? onStopRecording : undefined}
          onClick={isRecording ? onStopRecording : onRecord}
          size="sm"
          variant="outline"
        >
          {isRecording ? (
            <span className="text-muted-foreground">Press keys…</span>
          ) : bindings.length > 0 ? (
            bindings.map((binding) => (
              <Kbd key={binding}>{formatBinding(binding, platform)}</Kbd>
            ))
          ) : (
            <span className="text-muted-foreground">None</span>
          )}
        </Button>
      </div>
      {pending ? (
        <div
          className="mt-1.5 mb-1 flex flex-wrap items-center gap-2 rounded-lg bg-muted px-3 py-2"
          role="status"
        >
          <p className="min-w-0 flex-1">
            <Kbd>{formatBinding(pending.binding, platform)}</Kbd> is{" "}
            {pending.owner.name}’s already.
          </p>
          <Button onClick={onKeep} size="sm" variant="ghost">
            Cancel
          </Button>
          <Button onClick={onMove} size="sm">
            Move it here
          </Button>
        </div>
      ) : null}
    </li>
  )
}
