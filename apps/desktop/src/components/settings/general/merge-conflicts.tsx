import { Checkbox } from "@repo/ui/components/checkbox"
import { useId } from "react"

import { usePreferences } from "@/lib/chat/preferences"

/** Whether chats are told about the conflicts of their pull requests. */
export function MergeConflicts() {
  const id = useId()
  const isOn = usePreferences((state) => state.resolveConflicts)
  const setOn = usePreferences((state) => state.setResolveConflicts)

  return (
    <section className="flex flex-col gap-4">
      <header className="flex flex-col gap-1">
        <h3 className="text-base font-medium">Merge conflicts</h3>
        <p className="text-muted-foreground">
          What happens when a pull request you opened can’t merge.
        </p>
      </header>
      <div className="flex gap-3 py-1">
        <Checkbox
          aria-describedby={`${id}-description`}
          checked={isOn}
          className="mt-1"
          id={id}
          onCheckedChange={(checked) => setOn(checked === true)}
        />
        <label className="flex-1" htmlFor={id}>
          <span className="block font-medium">
            Ask the agent to resolve them
          </span>
          <span
            className="block text-muted-foreground"
            id={`${id}-description`}
          >
            Sends a message in the chat linked to it, once per commit, with that
            chat’s model and access. A chat at work gets it when it’s done.
          </span>
        </label>
      </div>
    </section>
  )
}
