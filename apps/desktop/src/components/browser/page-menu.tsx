import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@repo/ui/components/dropdown-menu"

import { getPage } from "@/lib/browser/engine"
import type { SelectMenu } from "@/lib/browser/page"
import { showError } from "@/lib/errors"

interface Props {
  tabId: string
  menu: SelectMenu
  scale: number
}

/** The list of a page's `<select>`, which the browser can't draw itself. */
export function PageMenu({ tabId, menu, scale }: Props) {
  const { rect, options, selected } = menu
  const choose = (index: number | undefined) => {
    getPage(tabId)
      ?.chooseOption(index)
      .catch((error: unknown) => showError(error, "Couldn’t choose that"))
  }
  return (
    <DropdownMenu onOpenChange={(open) => !open && choose(undefined)} open>
      <DropdownMenuTrigger
        aria-label="Options"
        className="pointer-events-none absolute"
        style={{
          left: rect.x * scale,
          top: rect.y * scale,
          width: rect.width * scale,
          height: rect.height * scale,
        }}
      />
      <DropdownMenuContent align="start" className="max-h-72 min-w-40">
        <DropdownMenuRadioGroup
          onValueChange={(value: string) => choose(Number(value))}
          value={String(selected)}
        >
          {options.map(({ label, isDisabled }, index) => (
            <DropdownMenuRadioItem
              disabled={isDisabled}
              // biome-ignore lint/suspicious/noArrayIndexKey: an option is its place.
              key={index}
              value={String(index)}
            >
              {label || " "}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
