import { Input } from "@repo/ui/components/input"
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@repo/ui/components/popover"
import { cn } from "@repo/ui/lib/utils"
import { Check } from "lucide-react"
import {
  type KeyboardEvent,
  type ReactElement,
  type ReactNode,
  useId,
  useRef,
  useState,
} from "react"

/** One thing to choose. */
export interface MenuItem {
  id: string
  icon: ReactNode
  label: string
  isMono?: boolean
  /** A quieter second line. */
  detail?: string
  hint?: string
  isSelected?: boolean
  isDisabled?: boolean
  onSelect: () => void
}

export interface MenuGroup {
  label?: string
  items: MenuItem[]
}

interface Props {
  /** The button, with what it says as `children`. */
  trigger: ReactElement
  children: ReactNode
  searchLabel: string
  /** What to list for a search, which is lowercase and trimmed. */
  getGroups: (query: string, typed: string) => MenuGroup[]
  /** Said when nothing matches. */
  empty: string
  /** What stays under the list. It gets a way to close the menu. */
  footer?: (close: () => void) => ReactNode
  onOpenChange?: (open: boolean) => void
}

/** A button that opens a list to search, with groups and the arrow keys. */
export function SearchMenu({
  trigger,
  children,
  searchLabel,
  getGroups,
  empty,
  footer,
  onOpenChange,
}: Props) {
  const id = useId()
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState("")
  const [active, setActive] = useState(0)
  const search = useRef<HTMLInputElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const groups = open
    ? getGroups(query.trim().toLowerCase(), query).filter(
        ({ items }) => items.length > 0
      )
    : []
  const items = groups.flatMap((group) => group.items)
  const current = Math.min(active, items.length - 1)

  function change(next: boolean): void {
    setOpen(next)
    setQuery("")
    setActive(0)
    onOpenChange?.(next)
  }

  function select(item: MenuItem | undefined): void {
    if (!item || item.isDisabled) return
    change(false)
    if (!item.isSelected) item.onSelect()
  }

  function moveTo(index: number): void {
    setActive(index)
    list.current
      ?.querySelector(`[data-index="${index}"]`)
      ?.scrollIntoView({ block: "nearest" })
  }

  function onKeyDown(event: KeyboardEvent): void {
    // Enter can end a composed character instead of choosing.
    if (event.nativeEvent.isComposing || !items.length) return
    if (event.key === "ArrowDown") moveTo((current + 1) % items.length)
    else if (event.key === "ArrowUp") {
      moveTo((current - 1 + items.length) % items.length)
    } else if (event.key === "Enter") select(items[current])
    else return
    event.preventDefault()
  }

  let index = -1
  return (
    <Popover onOpenChange={change} open={open}>
      <PopoverTrigger render={trigger}>{children}</PopoverTrigger>
      <PopoverContent
        align="start"
        className="w-80 max-w-[calc(100vw-2rem)] gap-0 overflow-hidden p-0"
        initialFocus={() => search.current}
      >
        <Input
          aria-activedescendant={items.length ? `${id}-${current}` : undefined}
          aria-controls={id}
          aria-expanded
          aria-label={searchLabel}
          autoComplete="off"
          className="h-10 rounded-none border-0 border-b bg-transparent px-3 shadow-none focus-visible:border-border focus-visible:ring-0 dark:bg-transparent"
          onChange={(event) => {
            setQuery(event.target.value)
            setActive(0)
          }}
          onKeyDown={onKeyDown}
          placeholder={searchLabel}
          ref={search}
          role="combobox"
          spellCheck={false}
          value={query}
        />
        <div
          className="max-h-72 scroll-fade overflow-y-auto p-1"
          id={id}
          ref={list}
          role="listbox"
        >
          {groups.map((group, position) => (
            // biome-ignore lint/a11y/useSemanticElements: a listbox groups its options this way
            <div
              aria-label={group.label}
              key={group.label ?? position}
              role="group"
            >
              {group.label && (
                <p className="px-2 pt-2 pb-1 text-xs text-muted-foreground">
                  {group.label}
                </p>
              )}
              {group.items.map((item) => {
                index += 1
                const at = index
                return (
                  // biome-ignore lint/a11y/useKeyWithClickEvents: the search field has the focus and its keys
                  <div
                    aria-disabled={item.isDisabled}
                    aria-selected={item.isSelected ?? false}
                    className={cn(
                      "flex min-h-8 cursor-default items-center gap-2.5 rounded-md px-2 py-1.5 text-sm [&>svg]:size-4 [&>svg]:shrink-0",
                      at === current && "bg-accent text-accent-foreground",
                      item.isDisabled && "opacity-50"
                    )}
                    data-index={at}
                    id={`${id}-${at}`}
                    key={item.id}
                    onClick={() => select(item)}
                    onPointerMove={() => setActive(at)}
                    role="option"
                    tabIndex={-1}
                  >
                    {item.icon}
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span
                        className={cn("truncate", item.isMono && "font-mono")}
                        title={item.label}
                      >
                        {item.label}
                      </span>
                      {item.detail && (
                        <span className="truncate font-mono text-xs text-muted-foreground">
                          {item.detail}
                        </span>
                      )}
                    </span>
                    {item.hint && (
                      <span className="max-w-28 shrink-0 truncate text-xs text-muted-foreground">
                        {item.hint}
                      </span>
                    )}
                    {item.isSelected && <Check aria-hidden="true" />}
                  </div>
                )
              })}
            </div>
          ))}
          {!items.length && (
            <p className="px-2 py-3 text-sm text-muted-foreground">{empty}</p>
          )}
        </div>
        {footer && (
          <div className="border-t p-1">{footer(() => change(false))}</div>
        )}
      </PopoverContent>
    </Popover>
  )
}
