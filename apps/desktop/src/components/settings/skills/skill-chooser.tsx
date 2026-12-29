import { Button } from "@repo/ui/components/button"
import { Checkbox } from "@repo/ui/components/checkbox"
import { InputGroup, InputGroupInput } from "@repo/ui/components/input-group"
import { Kbd } from "@repo/ui/components/kbd"
import { Spinner } from "@repo/ui/components/spinner"
import { type KeyboardEvent, useEffect, useRef, useState } from "react"

import { AgentMarks } from "@/components/settings/skills/agent-marks"
import { OfferedSkillRow } from "@/components/settings/skills/offered-skill-row"
import { SkillReader } from "@/components/settings/skills/skill-reader"
import { hasModifier, modifierKey } from "@/lib/platform"
import { listAgents } from "@/lib/skills/describe"
import { matchesSkill } from "@/lib/skills/search"
import type { AgentId } from "@/models/chat"
import type { OfferedSkill } from "@/models/skills"

interface Props {
  skills: readonly OfferedSkill[]
  /** The agents that get what is installed. */
  agents: readonly AgentId[]
  isInstalling: boolean
  onInstall: (names: string[]) => void
}

/** The skills of a repository beside the one being read, to choose from. */
export function SkillChooser({
  skills,
  agents,
  isInstalling,
  onInstall,
}: Props) {
  const [chosen, setChosen] = useState<readonly string[]>([])
  const [query, setQuery] = useState("")
  const [openName, setOpenName] = useState(
    () => (skills.find(isFree) ?? skills[0])?.name
  )
  const listRef = useRef<HTMLUListElement>(null)
  const shown = skills.filter((skill) => matchesSkill(skill, query))
  const open = shown.find(({ name }) => name === openName) ?? shown[0]
  const free = shown.filter(isFree).map(({ name }) => name)
  const isAll = free.length > 0 && free.every((name) => chosen.includes(name))

  // The arrow keys work as soon as the skills are there.
  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>('[tabindex="0"]')?.focus()
  }, [])

  function toggle(name: string): void {
    setChosen((names) =>
      names.includes(name)
        ? names.filter((other) => other !== name)
        : [...names, name]
    )
  }

  /** Chooses every skill the filter shows, or none of them. */
  function toggleAll(): void {
    setChosen((names) => {
      const others = names.filter((name) => !free.includes(name))
      return isAll ? others : [...others, ...free]
    })
  }

  function move(event: KeyboardEvent): void {
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key]
    if (!step || !open) return
    event.preventDefault()
    // From the filter, down goes to the skill that is open.
    const isInList = listRef.current?.contains(event.target as Node)
    const next = shown[shown.indexOf(open) + (isInList ? step : 0)]
    if (!next) return
    listRef.current
      ?.querySelector<HTMLElement>(`[data-skill="${CSS.escape(next.name)}"]`)
      ?.focus()
  }

  function onKeyDown(event: KeyboardEvent): void {
    if (event.key !== "Enter" || !hasModifier(event)) return
    event.preventDefault()
    if (chosen.length && !isInstalling) onInstall([...chosen])
  }

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: a shortcut for the Install button, from anywhere in it
    <div className="flex min-h-0 flex-1 flex-col" onKeyDown={onKeyDown}>
      <div className="flex min-h-0 flex-1 flex-col sm:flex-row">
        {/* biome-ignore lint/a11y/noStaticElementInteractions: the arrow keys move between the buttons in it */}
        <div
          className="flex max-h-52 shrink-0 flex-col border-b sm:max-h-none sm:w-60 sm:border-r sm:border-b-0"
          onKeyDown={move}
        >
          <div className="flex h-11 shrink-0 items-center gap-1 pr-2 pl-5">
            <Checkbox
              aria-label={isAll ? "Choose none" : "Choose all"}
              checked={isAll}
              disabled={!free.length || isInstalling}
              onCheckedChange={toggleAll}
            />
            <InputGroup className="flex-1 border-0 bg-transparent shadow-none dark:bg-transparent">
              <InputGroupInput
                aria-label="Filter the skills"
                autoComplete="off"
                onChange={({ target }) => setQuery(target.value)}
                placeholder={`Filter ${skills.length} ${skills.length === 1 ? "skill" : "skills"}`}
                spellCheck={false}
                value={query}
              />
            </InputGroup>
          </div>
          <ul
            aria-label="Skills"
            className="flex min-h-0 flex-1 scroll-fade flex-col gap-0.5 overflow-y-auto overscroll-contain px-2 pb-2"
            ref={listRef}
          >
            {shown.map((skill) => (
              <OfferedSkillRow
                isChosen={chosen.includes(skill.name)}
                isDisabled={isInstalling}
                isOpen={skill === open}
                key={skill.name}
                onOpen={() => setOpenName(skill.name)}
                onToggle={() => toggle(skill.name)}
                skill={skill}
              />
            ))}
          </ul>
        </div>
        {open ? (
          <SkillReader
            isChosen={chosen.includes(open.name)}
            isDisabled={isInstalling}
            key={open.name}
            onToggle={() => toggle(open.name)}
            skill={open}
          />
        ) : (
          <p className="m-auto p-6 text-muted-foreground">No skill matches.</p>
        )}
      </div>
      <footer className="flex h-15 shrink-0 items-center gap-4 border-t pr-3.5 pl-5">
        <p className="flex min-w-0 flex-1 items-center gap-2.5 text-muted-foreground">
          {agents.length > 0 && <AgentMarks agents={agents} />}
          <span className="truncate">
            {agents.length
              ? `For ${listAgents(agents)}`
              : "For the agents you set up"}
          </span>
        </p>
        <Button
          disabled={!chosen.length || isInstalling}
          onClick={() => onInstall([...chosen])}
        >
          {isInstalling && <Spinner />}
          {chosen.length
            ? `Install ${chosen.length} ${chosen.length === 1 ? "skill" : "skills"}`
            : "Install"}
          <Kbd
            aria-hidden="true"
            className="bg-primary-foreground/10 text-primary-foreground/70"
          >
            {modifierKey}↵
          </Kbd>
        </Button>
      </footer>
    </div>
  )
}

/** Whether a skill can be installed, as there is none with its name. */
function isFree({ isAdded, isTaken }: OfferedSkill): boolean {
  return !isAdded && !isTaken
}
