import { Button } from "@repo/ui/components/button"
import { CodeBlock } from "@repo/ui/components/code-block"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@repo/ui/components/collapsible"
import {
  Item,
  ItemActions,
  ItemContent,
  ItemMedia,
  ItemTitle,
} from "@repo/ui/components/item"
import { cn } from "@repo/ui/lib/utils"
import { ChevronRight, FileMinus2, FilePen, FilePlus2 } from "lucide-react"
import { type ReactNode, useState } from "react"

import { ChangeBar } from "@/components/chat/reply/change-bar"
import { DiffLines } from "@/components/chat/reply/diff-lines"
import { LineCount } from "@/components/chat/reply/line-count"
import type { DiffComments } from "@/hooks/line-comments/use-diff-comments"
import { folderName } from "@/lib/chat/workspaces"
import type { FileDiff } from "@/models/agents/session"

/** Enough to tell what a change is about without taking over the reply. */
const PREVIEW_LINES = 12
/** Hiding fewer than this isn't worth a click. */
const MIN_HIDDEN = 5

const changes = {
  created: { icon: FilePlus2, label: "New" },
  edited: { icon: FilePen, label: undefined },
  deleted: { icon: FileMinus2, label: "Deleted" },
}

interface Props {
  diff: FileDiff
  isUndone: boolean
  /** The lines of the biggest change, to compare this one with. */
  most?: number
  /** Sits at the end of the row, outside of what opens it. */
  action?: ReactNode
  /** Where comments on its lines go. */
  comments?: DiffComments
}

/** One file a reply changed. It opens to show the lines. */
export function ChangedFile({ diff, isUndone, most, action, comments }: Props) {
  const [showsAll, setShowsAll] = useState(false)
  const { icon: Icon, label } = changes[diff.change]
  // Above a list, the summary says it for all of them.
  const isPutBack = isUndone && !most
  const note = [diff.isBinary && "Not text", isPutBack ? "Put back" : label]
    .filter(Boolean)
    .join(" · ")
  const name = folderName(diff.path)
  const parent = diff.path.slice(0, -name.length).replace(/[\\/]$/, "")
  const hidden = diff.lines.length - PREVIEW_LINES
  const isCut = !showsAll && hidden >= MIN_HIDDEN

  return (
    <Collapsible role="listitem">
      <div className="flex items-center transition-colors hover:bg-muted/40">
        <Item
          className={cn(
            "group/file min-h-10 min-w-0 flex-1 cursor-pointer flex-nowrap rounded-none border-0 px-3 py-0 text-left focus-visible:ring-inset disabled:cursor-default",
            isUndone && "opacity-60"
          )}
          render={<CollapsibleTrigger disabled={!diff.lines.length} />}
          size="xs"
          title={diff.path}
        >
          <ItemMedia className="text-muted-foreground" variant="icon">
            <Icon />
          </ItemMedia>
          <ItemContent className="min-w-0 flex-row items-baseline gap-2!">
            <ItemTitle className="block max-w-full shrink-0 truncate font-medium">
              {name}
            </ItemTitle>
            {parent && (
              <span className="min-w-0 truncate text-xs text-muted-foreground">
                {parent}
              </span>
            )}
            <ChevronRight
              aria-hidden="true"
              className="-ml-1 size-3.5 shrink-0 self-center text-muted-foreground transition-transform duration-200 group-disabled/file:invisible group-aria-expanded/file:rotate-90 motion-reduce:transition-none"
            />
          </ItemContent>
          <ItemActions className="shrink-0">
            {note && (
              <span className="text-xs text-muted-foreground">{note}</span>
            )}
            <LineCount added={diff.added} removed={diff.removed} />
            {most && <ChangeBar diff={diff} most={most} />}
          </ItemActions>
        </Item>
        {action}
      </div>
      <CollapsibleContent className="h-(--collapsible-panel-height) overflow-hidden transition-[height] duration-200 data-ending-style:h-0 data-starting-style:h-0 motion-reduce:transition-none">
        <CodeBlock
          className="rounded-none border-0 border-t bg-muted/30 dark:bg-muted/30"
          size="sm"
        >
          <DiffLines
            className="max-h-none"
            comments={comments}
            diff={diff}
            limit={isCut ? PREVIEW_LINES : undefined}
          />
          {hidden >= MIN_HIDDEN && (
            <Button
              aria-expanded={showsAll}
              className="w-full justify-start rounded-none border-0 px-3 font-sans font-normal text-muted-foreground"
              onClick={() => setShowsAll(!showsAll)}
              size="sm"
              variant="ghost"
            >
              {isCut ? `Show ${hidden} more lines` : "Show fewer lines"}
            </Button>
          )}
        </CodeBlock>
      </CollapsibleContent>
    </Collapsible>
  )
}
