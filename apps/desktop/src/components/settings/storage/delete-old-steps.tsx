import { Switch } from "@repo/ui/components/switch"
import { useId } from "react"

import { usePreferences } from "@/lib/chat/preferences"

/** Whether the thoughts and tool calls of old replies are deleted for good. */
export function DeleteOldSteps() {
  const id = useId()
  const deletes = usePreferences((state) => state.deleteOldSteps === true)
  const setDeletes = usePreferences((state) => state.setDeleteOldSteps)

  return (
    <section className="flex items-start gap-6">
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <label className="text-base font-medium" htmlFor={id}>
          Delete old tool calls
        </label>
        <p className="text-muted-foreground" id={`${id}-description`}>
          Once chat history passes 1 GB, deletes the thinking and tool calls of
          replies in chats without activity for 30 days, and those of subagents
          and tasks after 2 days. Messages, answers, plans and changed files
          stay. This is permanent, and only on this computer.
        </p>
      </div>
      <Switch
        aria-describedby={`${id}-description`}
        checked={deletes}
        className="mt-1"
        id={id}
        onCheckedChange={setDeletes}
      />
    </section>
  )
}
