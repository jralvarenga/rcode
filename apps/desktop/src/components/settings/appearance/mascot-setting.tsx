import { Checkbox } from "@repo/ui/components/checkbox"
import { useId } from "react"

import { usePreferences } from "@/lib/chat/preferences"

/** Turns the cat on the composer on or off. */
export function MascotSetting() {
  const id = useId()
  const showCat = usePreferences((state) => state.showCat)
  const setShowCat = usePreferences((state) => state.setShowCat)
  return (
    <section className="flex flex-col gap-4">
      <header className="flex flex-col gap-1">
        <h3 className="text-base font-medium">Mascot</h3>
        <p className="text-muted-foreground">
          Sits on the composer and shows what the agent is doing.
        </p>
      </header>
      <div className="flex gap-3 py-1">
        <Checkbox
          aria-describedby={`${id}-cat-description`}
          checked={showCat}
          className="mt-1"
          id={`${id}-cat`}
          onCheckedChange={(checked) => setShowCat(checked === true)}
        />
        <label className="flex-1" htmlFor={`${id}-cat`}>
          <span className="block font-medium">Show the mascot</span>
          <span
            className="block text-muted-foreground"
            id={`${id}-cat-description`}
          >
            Animates while the agent thinks, edits, runs commands and waits for
            an answer.
          </span>
        </label>
      </div>
    </section>
  )
}
