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
import { ChevronRight, FileMinus2, FilePen, FilePlus2 } from "lucide-react"

import { DiffLines } from "@/components/chat/reply/diff-lines"
import { LineCount } from "@/components/chat/reply/line-count"
import { folderName } from "@/lib/chat/workspaces"
import type { FileDiff } from "@/models/agents/session"

const changes = {
  created: { icon: FilePlus2, label: "New" },
  edited: { icon: FilePen, label: undefined },
  deleted: { icon: FileMinus2, label: "Deleted" },
}

interface Props {
  diff: FileDiff
}

/** One file a reply changed. It opens to show the lines. */
export function ChangedFile({ diff }: Props) {
  const { icon: Icon, label } = changes[diff.change]
  const name = folderName(diff.path)
  const parent = diff.path.slice(0, -name.length).replace(/[\\/]$/, "")

  return (
    <Collapsible role="listitem">
      <Item
        className="group/file cursor-pointer flex-nowrap rounded-none border-0 px-3 text-left hover:bg-muted/50 focus-visible:ring-inset"
        render={<CollapsibleTrigger disabled={!diff.lines.length} />}
        size="xs"
        title={diff.path}
      >
        <ItemMedia className="text-muted-foreground" variant="icon">
          <Icon />
        </ItemMedia>
        <ItemContent className="min-w-0 flex-row items-baseline gap-2!">
          <ItemTitle className="block max-w-full shrink-0 truncate font-normal">
            {name}
          </ItemTitle>
          <span className="min-w-0 truncate text-xs text-muted-foreground">
            {parent}
          </span>
        </ItemContent>
        <ItemActions className="shrink-0">
          {diff.isBinary && (
            <span className="text-xs text-muted-foreground">Not text</span>
          )}
          {label && (
            <span className="text-xs text-muted-foreground">{label}</span>
          )}
          <LineCount added={diff.added} removed={diff.removed} />
          <ChevronRight
            aria-hidden="true"
            className="size-3.5 text-muted-foreground transition-transform duration-200 group-disabled/file:invisible group-aria-expanded/file:rotate-90 motion-reduce:transition-none"
          />
        </ItemActions>
      </Item>
      <CollapsibleContent className="h-(--collapsible-panel-height) overflow-hidden transition-[height] duration-200 data-ending-style:h-0 data-starting-style:h-0 motion-reduce:transition-none">
        <CodeBlock className="rounded-none border-0 border-t" size="sm">
          <DiffLines diff={diff} />
        </CodeBlock>
      </CollapsibleContent>
    </Collapsible>
  )
}
