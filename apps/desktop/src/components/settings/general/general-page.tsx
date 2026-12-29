import { Checkbox } from "@repo/ui/components/checkbox"
import { Kbd } from "@repo/ui/components/kbd"
import { RadioGroup, RadioGroupItem } from "@repo/ui/components/radio-group"
import { useQuery } from "@tanstack/react-query"
import { getVersion } from "@tauri-apps/api/app"
import { isTauri } from "@tauri-apps/api/core"
import { useId } from "react"

import { DefaultEditor } from "@/components/settings/general/default-editor"
import { KeepAwake } from "@/components/settings/general/keep-awake"
import { MergeConflicts } from "@/components/settings/general/merge-conflicts"
import { Settling } from "@/components/settings/general/settling"
import { usePreferences } from "@/lib/chat/preferences"
import { isMacTauri, modifierKey } from "@/lib/platform"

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

/** What applies to every chat, and the editor folders open in. */
export function GeneralPage() {
  const id = useId()
  const followUps = usePreferences((state) => state.followUps)
  const setFollowUps = usePreferences((state) => state.setFollowUps)
  const suggestions = usePreferences((state) => state.suggestions)
  const setSuggestions = usePreferences((state) => state.setSuggestions)
  const showCat = usePreferences((state) => state.showCat)
  const setShowCat = usePreferences((state) => state.setShowCat)
  const showBrowser = usePreferences((state) => state.showBrowser)
  const setShowBrowser = usePreferences((state) => state.setShowBrowser)
  const isDesktop = isTauri()
  const version = useQuery({
    queryKey: ["app-version"],
    queryFn: getVersion,
    enabled: isDesktop,
    staleTime: Number.POSITIVE_INFINITY,
  })

  return (
    <div className="flex max-w-xl flex-col gap-8">
      {isDesktop && (
        <dl className="flex items-center justify-between gap-4">
          <dt className="font-medium">App version</dt>
          <dd className="font-mono text-muted-foreground">
            {version.data ?? (version.isError ? "Unavailable" : "Loading…")}
          </dd>
        </dl>
      )}
      <section className="flex flex-col gap-4">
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
      <section className="flex flex-col gap-4">
        <header className="flex flex-col gap-1">
          <h3 className="text-base font-medium">Suggestions</h3>
          <p className="text-muted-foreground">
            After a reply, the agent guesses what you'll write next.
          </p>
        </header>
        <div className="flex gap-3 py-1">
          <Checkbox
            aria-describedby={`${id}-suggestions-description`}
            checked={suggestions}
            className="mt-1"
            id={`${id}-suggestions`}
            onCheckedChange={(checked) => setSuggestions(checked === true)}
          />
          <label className="flex-1" htmlFor={`${id}-suggestions`}>
            <span className="block font-medium">Suggest a reply</span>
            <span
              className="block text-muted-foreground"
              id={`${id}-suggestions-description`}
            >
              Shows it in the empty composer. Press <Kbd>Tab</Kbd> to use it, or{" "}
              <Kbd>Esc</Kbd> to dismiss it. Guessing uses a little of the
              agent's plan, and applies to chats from their next message.
            </span>
          </label>
        </div>
      </section>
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
              Animates while the agent thinks, edits, runs commands and waits
              for an answer.
            </span>
          </label>
        </div>
      </section>
      <section className="flex flex-col gap-4">
        <header className="flex flex-col gap-1">
          <h3 className="text-base font-medium">Built-in browser</h3>
          <p className="text-muted-foreground">
            Where agents open, use and record web pages.
          </p>
        </header>
        <div className="flex gap-3 py-1">
          <Checkbox
            aria-describedby={`${id}-browser-description`}
            checked={showBrowser}
            className="mt-1"
            id={`${id}-browser`}
            onCheckedChange={(checked) => setShowBrowser(checked === true)}
          />
          <label className="flex-1" htmlFor={`${id}-browser`}>
            <span className="block font-medium">Show pages agents open</span>
            <span
              className="block text-muted-foreground"
              id={`${id}-browser-description`}
            >
              Floats the page over the chat. Either way it’s in the chat’s
              browser.
            </span>
          </label>
        </div>
      </section>
      <DefaultEditor />
      <Settling />
      {isMacTauri && <KeepAwake />}
      <MergeConflicts />
    </div>
  )
}
