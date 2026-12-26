import { Checkbox } from "@repo/ui/components/checkbox"
import { useId } from "react"

import { usePreferences } from "@/lib/chat/preferences"

/** Whether agents at work keep the computer from going to sleep. */
export function KeepAwake() {
  const id = useId()
  const keepAwake = usePreferences((state) => state.keepAwake)
  const setKeepAwake = usePreferences((state) => state.setKeepAwake)

  return (
    <section className="flex flex-col gap-4">
      <header className="flex flex-col gap-1">
        <h3 className="text-base font-medium">Background work</h3>
        <p className="text-muted-foreground">
          Agents go on after you close the window. rcode stays in the menu bar
          until they finish, then quits.
        </p>
      </header>
      <div className="flex gap-3 py-1">
        <Checkbox
          aria-describedby={`${id}-description`}
          checked={keepAwake}
          className="mt-1"
          id={id}
          onCheckedChange={(checked) => setKeepAwake(checked === true)}
        />
        <label className="flex-1" htmlFor={id}>
          <span className="block font-medium">
            Keep this Mac awake while agents work
          </span>
          <span
            className="block text-muted-foreground"
            id={`${id}-description`}
          >
            The screen can still turn off. Closing a laptop’s lid still puts it
            to sleep.
          </span>
        </label>
      </div>
    </section>
  )
}
