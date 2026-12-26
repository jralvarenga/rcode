import { Checkbox } from "@repo/ui/components/checkbox"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@repo/ui/components/select"
import { useId } from "react"

import { usePreferences } from "@/lib/chat/preferences"

const NEVER = "never"
const items = [
  ...[1, 3, 7, 14, 30, 90].map((days) => ({
    value: String(days),
    label: days === 1 ? "1 day" : `${days} days`,
  })),
  { value: NEVER, label: "Never" },
]

/** When chats move to Settled on their own. */
export function Settling() {
  const id = useId()
  const afterDays = usePreferences((state) => state.settleAfterDays)
  const setAfterDays = usePreferences((state) => state.setSettleAfterDays)
  const onMerge = usePreferences((state) => state.settleOnMerge)
  const setOnMerge = usePreferences((state) => state.setSettleOnMerge)

  return (
    <section className="flex flex-col gap-4">
      <header className="flex flex-col gap-1">
        <h3 className="text-base font-medium">Settling</h3>
        <p className="text-muted-foreground">
          Chats that are done move to Settled, at the bottom of the sidebar, and
          their worktrees are deleted. Branches and uncommitted files stay. A
          new message brings a chat back. Pinned chats never settle on their
          own.
        </p>
      </header>
      <div className="flex items-center justify-between gap-4 py-1">
        <label className="font-medium" htmlFor={`${id}-days`}>
          Settle quiet chats after
        </label>
        <Select
          items={items}
          onValueChange={(value) =>
            setAfterDays(value === NEVER ? null : Number(value))
          }
          value={afterDays === null ? NEVER : String(afterDays)}
        >
          <SelectTrigger id={`${id}-days`} size="sm">
            <SelectValue />
          </SelectTrigger>
          <SelectContent align="end" alignItemWithTrigger={false}>
            {items.map(({ value, label }) => (
              <SelectItem key={value} value={value}>
                {label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="flex gap-3 py-1">
        <Checkbox
          aria-describedby={`${id}-merge-description`}
          checked={onMerge}
          className="mt-1"
          id={`${id}-merge`}
          onCheckedChange={(checked) => setOnMerge(checked === true)}
        />
        <label className="flex-1" htmlFor={`${id}-merge`}>
          <span className="block font-medium">
            Settle when its pull requests are merged
          </span>
          <span
            className="block text-muted-foreground"
            id={`${id}-merge-description`}
          >
            As soon as the last open one is merged. One closed without merging
            doesn’t hold it back.
          </span>
        </label>
      </div>
    </section>
  )
}
