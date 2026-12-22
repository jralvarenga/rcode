import { Kbd } from "@repo/ui/components/kbd"
import { RadioGroup, RadioGroupItem } from "@repo/ui/components/radio-group"
import { useId } from "react"

import { usePreferences } from "@/lib/chat/preferences"
import { modifierKey } from "@/lib/platform"

const options = [
  {
    value: "steer",
    title: "Steer",
    description:
      "Stops the agent and sends your message right away. What it did so far stays.",
  },
  {
    value: "queue",
    title: "Queue",
    description:
      "Holds your message until the agent finishes. You can still steer with it from above the composer.",
  },
] as const

/** What applies to every chat. */
export function GeneralPage() {
  const id = useId()
  const followUps = usePreferences((state) => state.followUps)
  const setFollowUps = usePreferences((state) => state.setFollowUps)

  return (
    <section className="flex max-w-xl flex-col gap-4">
      <header className="flex flex-col gap-1">
        <h3 className="text-base font-medium" id={id}>
          Messages while an agent works
        </h3>
        <p className="text-muted-foreground">
          What happens when you send a message before the agent is done.
        </p>
      </header>
      <RadioGroup
        aria-labelledby={id}
        onValueChange={(value) => {
          const option = options.find((option) => option.value === value)
          if (option) setFollowUps(option.value)
        }}
        value={followUps}
      >
        {options.map(({ value, title, description }) => (
          <div className="flex gap-3 py-1" key={value}>
            <RadioGroupItem
              aria-describedby={`${id}-${value}-description`}
              className="mt-1"
              id={`${id}-${value}`}
              value={value}
            />
            <label className="flex-1" htmlFor={`${id}-${value}`}>
              <span className="block font-medium">{title}</span>
              <span
                className="block text-muted-foreground"
                id={`${id}-${value}-description`}
              >
                {description}
              </span>
            </label>
          </div>
        ))}
      </RadioGroup>
      <p className="text-muted-foreground">
        Send with <Kbd>{modifierKey}↵</Kbd> to{" "}
        {followUps === "steer" ? "queue" : "steer with"} one message instead.
      </p>
    </section>
  )
}
