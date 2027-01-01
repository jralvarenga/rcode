import { $createHeadingNode, $createQuoteNode } from "@lexical/rich-text"
import {
  activeEditor$,
  applyFormat$,
  applyListType$,
  convertSelectionToNode$,
  currentBlockType$,
  currentFormat$,
  currentListType$,
  editorInTable$,
  insertCodeBlock$,
  insertImage$,
  insertTable$,
  insertThematicBreak$,
  openLinkEditDialog$,
  useCellValues,
  usePublisher,
} from "@mdxeditor/editor"
import { Button } from "@repo/ui/components/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@repo/ui/components/dropdown-menu"
import { Kbd } from "@repo/ui/components/kbd"
import { Separator } from "@repo/ui/components/separator"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@repo/ui/components/tooltip"
import { cn } from "@repo/ui/lib/utils"
import { $createParagraphNode, REDO_COMMAND, UNDO_COMMAND } from "lexical"
import {
  Bold,
  ChevronDown,
  Code,
  ImagePlus,
  Italic,
  Link,
  List,
  ListChecks,
  ListOrdered,
  type LucideIcon,
  Minus,
  Redo2,
  SquareCode,
  Strikethrough,
  Table,
  Undo2,
} from "lucide-react"
import { type ReactNode, useRef } from "react"

import {
  pendingAddress,
  pictureTypes,
  takePictures,
} from "@/lib/pictures/pending"

const blocks = [
  { id: "paragraph", label: "Text", className: "" },
  { id: "h1", label: "Title", className: "text-lg font-medium" },
  { id: "h2", label: "Heading", className: "text-base font-medium" },
  { id: "h3", label: "Subheading", className: "font-medium" },
  { id: "h4", label: "Small heading", className: "font-medium" },
  { id: "quote", label: "Quote", className: "text-muted-foreground" },
] as const

/** Lexical's bits for the format of the selected text. */
const formats = [
  { id: "bold", bit: 1, icon: Bold, label: "Bold", keys: "⌘B" },
  { id: "italic", bit: 2, icon: Italic, label: "Italic", keys: "⌘I" },
  {
    id: "strikethrough",
    bit: 4,
    icon: Strikethrough,
    label: "Strikethrough",
    keys: undefined,
  },
  { id: "code", bit: 16, icon: Code, label: "Code", keys: undefined },
] as const

const lists = [
  { id: "bullet", icon: List, label: "List" },
  { id: "number", icon: ListOrdered, label: "Numbered list" },
  { id: "check", icon: ListChecks, label: "Checklist" },
] as const

interface ToolbarProps {
  /** Leaves out what a short text doesn't need. */
  isCompact?: boolean
  canAddPictures?: boolean
  children: ReactNode
}

/** The editor's tools, made of rcode's own controls. */
export function EditorToolbar({
  isCompact = false,
  canAddPictures = false,
  children,
}: ToolbarProps) {
  const [editor, block, format, list, isInTable] = useCellValues(
    activeEditor$,
    currentBlockType$,
    currentFormat$,
    currentListType$,
    editorInTable$
  )
  const convert = usePublisher(convertSelectionToNode$)
  const applyFormat = usePublisher(applyFormat$)
  const applyList = usePublisher(applyListType$)
  const editLink = usePublisher(openLinkEditDialog$)
  const insertTable = usePublisher(insertTable$)
  const insertCode = usePublisher(insertCodeBlock$)
  const insertRule = usePublisher(insertThematicBreak$)
  const insertImage = usePublisher(insertImage$)
  const picker = useRef<HTMLInputElement>(null)
  const current = blocks.find(({ id }) => id === block) ?? blocks[0]

  function changeBlock(id: string): void {
    const next = blocks.find((item) => item.id === id)?.id
    if (!next) return
    convert(() => {
      if (next === "paragraph") return $createParagraphNode()
      return next === "quote" ? $createQuoteNode() : $createHeadingNode(next)
    })
  }

  return (
    <>
      <div className="no-scrollbar flex min-w-0 items-center gap-0.5 overflow-x-auto scroll-fade-x">
        {!isCompact && (
          <>
            <Tool
              icon={Undo2}
              keys="⌘Z"
              label="Undo"
              onUse={() => editor?.dispatchCommand(UNDO_COMMAND, undefined)}
            />
            <Tool
              icon={Redo2}
              keys="⇧⌘Z"
              label="Redo"
              onUse={() => editor?.dispatchCommand(REDO_COMMAND, undefined)}
            />
            <Divider />
          </>
        )}
        <DropdownMenu>
          <DropdownMenuTrigger
            aria-label={`Style: ${current.label}`}
            disabled={isInTable}
            render={
              <Button
                className={cn(
                  "shrink-0 justify-between font-normal",
                  isCompact ? "w-28 text-muted-foreground" : "w-32"
                )}
                size="sm"
                variant="ghost"
              />
            }
          >
            {current.label}
            <ChevronDown className="size-3 text-muted-foreground" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-48">
            <DropdownMenuRadioGroup
              onValueChange={changeBlock}
              value={current.id}
            >
              {blocks.map(({ id, label, className }) => (
                <DropdownMenuRadioItem closeOnSelect key={id} value={id}>
                  <span className={className}>{label}</span>
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </DropdownMenuContent>
        </DropdownMenu>
        <Divider />
        {formats.map(({ id, bit, icon, label, keys }) => (
          <Tool
            icon={icon}
            isOn={(format & bit) !== 0}
            key={id}
            keys={keys}
            label={label}
            onUse={() => applyFormat(id)}
          />
        ))}
        <Tool icon={Link} keys="⌘K" label="Link" onUse={() => editLink()} />
        {canAddPictures && (
          <>
            <input
              accept={pictureTypes.join(",")}
              hidden
              multiple
              onChange={(event) => {
                const files = Array.from(event.currentTarget.files ?? [])
                for (const picture of takePictures(files)) {
                  insertImage({
                    src: pendingAddress(picture),
                    altText: picture.name.replace(/\.[^.]+$/, ""),
                  })
                }
                event.currentTarget.value = ""
              }}
              ref={picker}
              type="file"
            />
            <Tool
              icon={ImagePlus}
              isDisabled={isInTable}
              label="Picture"
              onUse={() => picker.current?.click()}
            />
          </>
        )}
        <Divider />
        {lists.map(({ id, icon, label }) => (
          <Tool
            icon={icon}
            isDisabled={isInTable}
            isOn={list === id}
            key={id}
            label={label}
            onUse={() => applyList(list === id ? "" : id)}
          />
        ))}
        <Divider />
        {!isCompact && (
          <Tool
            icon={Table}
            isDisabled={isInTable}
            label="Table"
            onUse={() => insertTable({ rows: 3, columns: 3 })}
          />
        )}
        <Tool
          icon={SquareCode}
          isDisabled={isInTable}
          label="Code block"
          onUse={() => insertCode({})}
        />
        {!isCompact && (
          <Tool
            icon={Minus}
            isDisabled={isInTable}
            label="Divider"
            onUse={() => insertRule()}
          />
        )}
      </div>
      {children}
    </>
  )
}

function Divider() {
  return (
    <Separator className="mx-1.5 h-4! self-center" orientation="vertical" />
  )
}

interface ToolProps {
  icon: LucideIcon
  label: string
  keys?: string
  isOn?: boolean
  isDisabled?: boolean
  onUse: () => void
}

function Tool({ icon: Icon, label, keys, isOn, isDisabled, onUse }: ToolProps) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            aria-label={label}
            aria-pressed={isOn}
            className={cn(
              "shrink-0",
              isOn
                ? "bg-accent text-accent-foreground"
                : "text-muted-foreground"
            )}
            disabled={isDisabled}
            onClick={onUse}
            // The text keeps its selection.
            onMouseDown={(event) => event.preventDefault()}
            size="icon-sm"
            variant="ghost"
          />
        }
      >
        <Icon />
      </TooltipTrigger>
      <TooltipContent>
        {label}
        {keys && <Kbd>{keys}</Kbd>}
      </TooltipContent>
    </Tooltip>
  )
}
