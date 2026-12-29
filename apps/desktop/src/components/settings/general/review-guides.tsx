import { InputGroup, InputGroupTextarea } from "@repo/ui/components/input-group"
import { useId, useState } from "react"

import { usePreferences } from "@/lib/chat/preferences"

const MOST_LETTERS = 4000

/** What agents should dwell on, skip or put first in review guides. */
export function ReviewGuides() {
  const id = useId()
  const saved = usePreferences((state) => state.reviewGuideInstructions)
  const save = usePreferences((state) => state.setReviewGuideInstructions)
  // Saved when the field is left, so a sync doesn't go out for each letter.
  const [draft, setDraft] = useState<string>()

  return (
    <section className="flex flex-col gap-4">
      <header className="flex flex-col gap-1">
        <h3 className="text-base font-medium" id={id}>
          Review guides
        </h3>
        <p className="text-muted-foreground" id={`${id}-description`}>
          What the agent should dwell on, skip or put first when it writes a
          pull request’s guide. Applies to the next guide.
        </p>
      </header>
      <InputGroup>
        <InputGroupTextarea
          aria-describedby={`${id}-description`}
          aria-labelledby={id}
          className="max-h-60 min-h-24"
          maxLength={MOST_LETTERS}
          onBlur={() => {
            if (draft !== undefined && draft !== saved) save(draft.trim())
            setDraft(undefined)
          }}
          onChange={(event) => setDraft(event.target.value)}
          placeholder="Start with the data model. Skip generated files. Call out anything that changes a public API."
          value={draft ?? saved}
        />
      </InputGroup>
    </section>
  )
}
