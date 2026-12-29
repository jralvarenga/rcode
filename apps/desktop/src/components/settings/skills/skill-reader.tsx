import { Button } from "@repo/ui/components/button"
import { Check, Plus } from "lucide-react"

import { describeSource } from "@/lib/skills/describe"
import { isFree } from "@/lib/skills/search"
import type { OfferedSkill } from "@/models/skills"

/** How many of its files are named. */
const SHOWN = 6

interface Props {
  skill: OfferedSkill
  isChosen: boolean
  isDisabled: boolean
  onToggle: () => void
}

/**
 * What a skill says, to read before it's installed. It's plain text on
 * purpose: Markdown would hide comments, which agents do read.
 */
export function SkillReader({ skill, isChosen, isDisabled, onToggle }: Props) {
  const { name, description, text, files, isCut } = skill
  const { isAdded, addedFrom, isTaken } = skill
  const more = files.length - SHOWN

  return (
    <article
      aria-label={name}
      className="flex min-h-0 min-w-0 flex-1 scroll-fade flex-col gap-6 overflow-y-auto overscroll-contain px-6 py-5"
    >
      <header className="flex flex-col gap-2">
        <div className="flex min-h-8 items-center gap-4">
          <h3 className="min-w-0 flex-1 truncate text-lg font-medium">
            {name}
          </h3>
          {isAdded ? (
            <span className="flex items-center gap-1.5 text-muted-foreground">
              <Check aria-hidden="true" className="size-4" />
              Added
            </span>
          ) : (
            isFree(skill) && (
              <Button
                aria-pressed={isChosen}
                disabled={isDisabled}
                onClick={onToggle}
                size="sm"
                variant={isChosen ? "secondary" : "outline"}
              >
                {isChosen ? <Check /> : <Plus />}
                {isChosen ? "Chosen" : "Choose"}
              </Button>
            )
          )}
        </div>
        <p className="leading-relaxed text-muted-foreground">
          {description || "It has no description."}
        </p>
        {addedFrom && (
          <p className="rounded-lg bg-muted/50 px-3 py-2">
            You already have a skill with this name from{" "}
            {describeSource(addedFrom)}. Remove that one first to install this
            one.
          </p>
        )}
        {isTaken && (
          <p className="rounded-lg bg-muted/50 px-3 py-2">
            You already have a skill with this name that rcode didn’t add.
            Remove yours first to install this one.
          </p>
        )}
      </header>
      {files.length > 0 && (
        <section className="flex flex-col gap-2">
          <h4 className="font-medium">Files that come with it</h4>
          <ul className="flex flex-col gap-1 font-mono text-xs text-muted-foreground">
            {files.slice(0, SHOWN).map((file) => (
              <li className="truncate" key={file} title={file}>
                {file}
              </li>
            ))}
            {more > 0 && <li className="font-sans">and {more} more</li>}
          </ul>
        </section>
      )}
      <section className="flex flex-col gap-3">
        <h4 className="font-medium">What agents read</h4>
        <pre className="font-mono text-xs leading-5 wrap-break-word whitespace-pre-wrap text-foreground/85">
          {text || "Nothing. Its file is empty."}
        </pre>
        {isCut && (
          <p className="text-muted-foreground">
            It goes on. The rest is in the repository.
          </p>
        )}
      </section>
    </article>
  )
}
