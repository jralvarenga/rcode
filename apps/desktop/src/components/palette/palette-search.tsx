import { Button } from "@repo/ui/components/button"
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandList,
} from "@repo/ui/components/command"
import { X } from "lucide-react"
import { type KeyboardEvent, useMemo, useState } from "react"

import { PaletteFooter } from "@/components/palette/palette-footer"
import { PalettePreview } from "@/components/palette/palette-preview"
import { PaletteResult } from "@/components/palette/palette-result"
import { PaletteTabs } from "@/components/palette/palette-tabs"
import { useOpenItem } from "@/hooks/palette/use-open-item"
import { usePaletteGroups } from "@/hooks/palette/use-palette-groups"
import { useHandler } from "@/hooks/use-handler"
import {
  nextTab,
  type PaletteItem,
  type PaletteTab,
  readQuery,
} from "@/lib/palette/items"
import { searchWords } from "@/lib/palette/match"
import { closePalette } from "@/lib/palette/store"

/** The shortest word messages are searched by. */
const MIN_WORD = 3

/** The search, its results and a preview of the highlighted chat. */
export function PaletteSearch() {
  const [typed, setTyped] = useState("")
  const [chosenTab, setChosenTab] = useState<PaletteTab>("all")
  /** The row the person moved to, until the search changes. */
  const [moved, setMoved] = useState<string>()
  const openItem = useOpenItem()

  const { query, isActionsOnly } = readQuery(typed)
  const tab = isActionsOnly ? "actions" : chosenTab
  const words = useMemo(() => searchWords(query), [query])
  const { groups, isSearching } = usePaletteGroups(tab, query)
  const items = groups.flatMap(({ items }) => items)
  // Messages come a moment later, so the first row is worked out each time.
  const highlighted = items.find(({ id }) => id === moved) ?? items[0]
  // Rows keep the item they rendered with, and actions are made again on every
  // render, so the one opened is the latest with its id.
  const openLatest = useHandler((item: PaletteItem, event: Event) =>
    openItem(items.find(({ id }) => id === item.id) ?? item, event)
  )

  const changeTab = (next: PaletteTab) => {
    setChosenTab(next)
    setMoved(undefined)
    // Without the `>`, which holds the search to actions.
    if (isActionsOnly) setTyped(query)
  }

  /** ← and → change the tab where the text has nowhere else to go. */
  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    const by = { ArrowLeft: -1, ArrowRight: 1 }[event.key]
    if (!by || event.nativeEvent.isComposing) return
    if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return
    const { selectionStart, selectionEnd, value } = event.currentTarget
    const edge = by < 0 ? 0 : value.length
    if (selectionStart !== edge || selectionEnd !== edge) return
    event.preventDefault()
    changeTab(nextTab(tab, by < 0 ? -1 : 1))
  }

  return (
    <>
      <Command
        className="h-[min(32rem,72vh)] ring-1 ring-foreground/10"
        filter={false}
        onQueryChange={(next) => {
          setTyped(next)
          setMoved(undefined)
        }}
        onValueChange={(value, { reason }) => {
          if (reason === "list-navigation" || reason === "item-hover") {
            setMoved(value ?? undefined)
          }
        }}
        query={typed}
        status={isSearching ? "loading" : "idle"}
        value={highlighted?.id ?? null}
      >
        <CommandInput
          onKeyDown={handleKeyDown}
          placeholder="Search chats, messages and commands"
        >
          <Button
            aria-label="Close"
            className="-mr-1.5 text-muted-foreground hover:text-foreground"
            onClick={closePalette}
            size="icon-sm"
            variant="ghost"
          >
            <X />
          </Button>
        </CommandInput>
        <PaletteTabs onTabChange={changeTab} tab={tab} />
        <CommandList className="max-h-none min-h-0 flex-1 px-1 pb-1">
          {groups.map(({ kind, heading, items }) => (
            <CommandGroup heading={heading} key={kind}>
              {items.map((item) => (
                <PaletteResult
                  item={item}
                  key={item.id}
                  onOpen={openLatest}
                  words={words}
                />
              ))}
            </CommandGroup>
          ))}
          <CommandEmpty className="px-6 text-muted-foreground not-data-empty:hidden">
            {emptyText(tab, words, isSearching)}
          </CommandEmpty>
        </CommandList>
        <PaletteFooter />
      </Command>
      {highlighted &&
        (highlighted.kind === "chats" || highlighted.kind === "messages") && (
          <PalettePreview item={highlighted} words={words} />
        )}
    </>
  )
}

/** Why the list is empty, and what to do about it. */
function emptyText(
  tab: PaletteTab,
  words: readonly string[],
  isSearching: boolean
): string {
  if (tab === "messages" && words.every(({ length }) => length < MIN_WORD)) {
    return words.length
      ? "Type a word of at least 3 letters."
      : "Search what you and your agents said. Quotes keep words together."
  }
  if (isSearching) return "Searching…"
  return words.length ? "Nothing found." : "Nothing here yet."
}
