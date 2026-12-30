import { Button } from "@repo/ui/components/button"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@repo/ui/components/input-group"
import { Search } from "lucide-react"
import { useId, useState } from "react"

import {
  type PendingMove,
  ShortcutRow,
} from "@/components/settings/keyboard/shortcut-row"
import { useKeyRecorder } from "@/hooks/shortcuts/use-key-recorder"
import { useShortcutOverrides } from "@/hooks/shortcuts/use-shortcut"
import { showError } from "@/lib/errors"
import { type Binding, formatBinding } from "@/lib/shortcuts/keys"
import { isChanged, resolveBindings } from "@/lib/shortcuts/overrides"
import {
  type Shortcut,
  type ShortcutId,
  shortcutGroups,
  shortcutScopes,
} from "@/lib/shortcuts/registry"
import { findConflict, placeRefusal, refusal } from "@/lib/shortcuts/rules"
import {
  moveBinding,
  platform,
  resetBindings,
  resetShortcuts,
  setBindings,
  shortcuts,
} from "@/lib/shortcuts/store"

/** Whether a shortcut has every word of a search in its name, place or keys. */
function matchesSearch(
  shortcut: Shortcut,
  bindings: readonly Binding[],
  words: readonly string[]
): boolean {
  const text = [
    shortcut.name,
    shortcut.group,
    shortcutScopes[shortcut.scope].label,
    ...bindings.map((binding) => formatBinding(binding, platform)),
  ]
    .join(" ")
    .toLowerCase()
  return words.every((word) => text.includes(word))
}

/**
 * Every shortcut by group, with a search. A click on one's keys records new
 * ones; keys that can't work are refused, and keys another shortcut in the
 * same place has are offered to move.
 */
export function KeyboardPage() {
  const id = useId()
  const overrides = useShortcutOverrides()
  const [query, setQuery] = useState("")
  const [recording, setRecordingId] = useState<ShortcutId>()
  const [pending, setPending] = useState<{ id: ShortcutId } & PendingMove>()

  const bindingsOf = (shortcut: Shortcut) =>
    resolveBindings(shortcut, overrides, platform)
  const hasChanges = shortcuts.some((shortcut) =>
    isChanged(shortcut.id, overrides, platform)
  )

  function record(shortcut: Shortcut, binding: Binding, code: string): void {
    const reason =
      refusal(binding, shortcut, platform) ??
      placeRefusal(binding, code, shortcut)
    if (reason) {
      showError(reason, "Choose other keys", { id: "shortcut-refused" })
      return
    }
    setRecordingId(undefined)
    const owner = findConflict(binding, shortcut, shortcuts, bindingsOf)
    if (owner) setPending({ id: shortcut.id, binding, owner })
    else setBindings(shortcut.id, [binding])
  }

  const current = shortcuts.find((shortcut) => shortcut.id === recording)
  useKeyRecorder({
    isRecording: current !== undefined,
    allowModifierPair: current?.scope === "global",
    onKeys: (binding, code) => {
      if (current) record(current, binding, code)
    },
    onCancel: () => setRecordingId(undefined),
  })

  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  const groups = shortcutGroups
    .map((group) => ({
      group,
      items: shortcuts.filter(
        (shortcut) =>
          shortcut.group === group &&
          matchesSearch(shortcut, bindingsOf(shortcut), words)
      ),
    }))
    .filter(({ items }) => items.length > 0)

  return (
    <div className="flex max-w-2xl flex-col gap-8">
      <div className="flex items-center gap-2">
        <InputGroup className="flex-1">
          <InputGroupAddon>
            <Search aria-hidden="true" />
          </InputGroupAddon>
          <InputGroupInput
            aria-label="Search shortcuts"
            autoComplete="off"
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search shortcuts"
            spellCheck={false}
            value={query}
          />
        </InputGroup>
        <Button
          disabled={!hasChanges}
          onClick={() => {
            setPending(undefined)
            resetShortcuts()
          }}
          variant="outline"
        >
          Reset all
        </Button>
      </div>
      {groups.map(({ group, items }) => (
        <section
          aria-labelledby={`${id}-${group}`}
          className="flex flex-col gap-2"
          key={group}
        >
          <h3 className="text-base font-medium" id={`${id}-${group}`}>
            {group}
          </h3>
          <ul className="flex flex-col">
            {items.map((shortcut) => (
              <ShortcutRow
                bindings={bindingsOf(shortcut)}
                isChanged={isChanged(shortcut.id, overrides, platform)}
                isRecording={recording === shortcut.id}
                key={shortcut.id}
                onClear={() => setBindings(shortcut.id, [])}
                onKeep={() => setPending(undefined)}
                onMove={() => {
                  if (!pending) return
                  moveBinding(pending.owner.id, shortcut.id, pending.binding)
                  setPending(undefined)
                }}
                onRecord={() => {
                  setPending(undefined)
                  setRecordingId(shortcut.id)
                }}
                onReset={() => {
                  setPending(undefined)
                  resetBindings(shortcut.id)
                }}
                onStopRecording={() => setRecordingId(undefined)}
                pending={pending?.id === shortcut.id ? pending : undefined}
                shortcut={shortcut}
              />
            ))}
          </ul>
        </section>
      ))}
      {groups.length === 0 ? (
        <p
          className="py-6 text-center text-sm text-muted-foreground"
          role="status"
        >
          No shortcuts match “{query.trim()}”.
        </p>
      ) : null}
    </div>
  )
}
