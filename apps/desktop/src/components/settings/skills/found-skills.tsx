import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@repo/ui/components/input-group"
import { Search } from "lucide-react"
import { useState } from "react"

import { AgentMarks } from "@/components/settings/skills/agent-marks"
import type { FoundSkill } from "@/models/skills"

interface Props {
  found: readonly FoundSkill[]
}

/** The skills that got here some other way, which rcode never touches. */
export function FoundSkills({ found }: Props) {
  const [query, setQuery] = useState("")
  if (!found.length) return null
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  const shown = found.filter(({ name, description }) => {
    const text = `${name} ${description}`.toLowerCase()
    return words.every((word) => text.includes(word))
  })

  return (
    <section className="flex flex-col gap-3">
      <header className="flex flex-col gap-1">
        <h3 className="flex items-baseline gap-2 text-base font-medium">
          Already on this computer
          <span className="font-mono text-xs font-normal text-muted-foreground tabular-nums">
            {found.length}
          </span>
        </h3>
        <p className="text-muted-foreground">
          Installed some other way. rcode doesn’t change, remove or sync these.
        </p>
      </header>
      <InputGroup>
        <InputGroupAddon>
          <Search aria-hidden="true" />
        </InputGroupAddon>
        <InputGroupInput
          aria-label="Search the skills on this computer"
          autoComplete="off"
          onChange={({ target }) => setQuery(target.value)}
          placeholder="Search skills"
          value={query}
        />
      </InputGroup>
      {shown.length ? (
        <ul className="divide-y">
          {shown.map(({ name, description, folder, agents }) => (
            <li
              className="flex min-h-16 flex-col justify-center py-3"
              key={name}
            >
              <p className="flex min-w-0 items-center gap-2">
                <span className="truncate font-medium">{name}</span>
                <AgentMarks agents={agents} />
              </p>
              <p className="truncate text-muted-foreground" title={description}>
                {description || "No description"}
              </p>
              <p
                className="truncate font-mono text-xs leading-5 text-muted-foreground"
                title={folder}
              >
                {folder}
              </p>
            </li>
          ))}
        </ul>
      ) : (
        <p className="rounded-xl border border-dashed px-4 py-8 text-center text-sm text-muted-foreground">
          No skill matches.
        </p>
      )}
    </section>
  )
}
