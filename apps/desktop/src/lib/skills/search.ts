import type { OfferedSkill, Skill } from "@/models/skills"

/** Whether a skill's name and description have every word of a search. */
export function matchesSkill(
  { name, description }: { name: string; description: string },
  query: string
): boolean {
  const text = `${name} ${description}`.toLowerCase()
  return query
    .toLowerCase()
    .split(/\s+/)
    .every((word) => text.includes(word))
}

/** Whether a skill can be installed, as there is none with its name. */
export function isFree({
  isAdded,
  addedFrom,
  isTaken,
}: Pick<OfferedSkill, "isAdded" | "addedFrom" | "isTaken">): boolean {
  return !isAdded && !addedFrom && !isTaken
}

/** The repositories skills were added from, the ones with most of them first. */
export function listSources(
  skills: readonly Pick<Skill, "source">[]
): { source: string; count: number }[] {
  const counts = new Map<string, number>()
  for (const { source } of skills) {
    counts.set(source, (counts.get(source) ?? 0) + 1)
  }
  return [...counts]
    .map(([source, count]) => ({ source, count }))
    .sort((a, b) => b.count - a.count)
}
