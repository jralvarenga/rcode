import { queryOptions } from "@tanstack/react-query"
import { isTauri } from "@tauri-apps/api/core"

import { callDesktop } from "@/lib/desktop"
import { errorMessage } from "@/lib/errors"
import { queryClient } from "@/lib/query-client"
import { describeSource } from "@/lib/skills/describe"
import {
  type Skill,
  type SkillSource,
  type Skills,
  type SyncedSkills,
  skillSourceSchema,
  skillsSchema,
} from "@/models/skills"

/** How to read the skills. Settings sync reads the same cache. */
export const skillsOptions = queryOptions({
  queryKey: ["skills"],
  queryFn: () => callDesktop("list_skills", {}, skillsSchema),
  // A sync compares with what is here at any time.
  gcTime: Number.POSITIVE_INFINITY,
  meta: { errorTitle: "Couldn’t read your skills" },
})

/** The skills as they were read last, or nothing before that. */
export function currentSkills(): Skills | undefined {
  return queryClient.getQueryData(skillsOptions.queryKey)
}

/** Reads the skills, and gives them to agents installed since. */
export function loadSkills(): Promise<Skills> {
  return queryClient.fetchQuery({ ...skillsOptions, staleTime: 0 })
}

/** Calls `onChange` whenever the skills were read or changed. */
export function onSkills(onChange: () => void): () => void {
  return queryClient.getQueryCache().subscribe((event) => {
    if (
      event.type === "updated" &&
      event.action.type === "success" &&
      event.query.queryKey[0] === skillsOptions.queryKey[0]
    ) {
      onChange()
    }
  })
}

/** Shows what is there now, also in the composer's list of skills. */
async function keep(change: Promise<Skills>): Promise<Skills> {
  const skills = await change
  await queryClient.cancelQueries({ queryKey: skillsOptions.queryKey })
  queryClient.setQueryData(skillsOptions.queryKey, skills)
  void queryClient.invalidateQueries({ queryKey: ["agent-extras"] })
  return skills
}

/** Says which skills a repository has. */
export function readSkillSource(source: string): Promise<SkillSource> {
  return callDesktop("read_skill_source", { source }, skillSourceSchema)
}

export type SkillPick = {
  source: string
  /** The version, or the latest without one. */
  commit: string | null
  names: string[]
}

/** Installs skills of a repository for every agent, or updates them. */
export function installSkills(pick: SkillPick): Promise<Skills> {
  return keep(callDesktop("install_skills", pick, skillsSchema)).catch(
    (error: unknown) => {
      // Some can be there all the same.
      void queryClient.invalidateQueries({ queryKey: skillsOptions.queryKey })
      throw error
    }
  )
}

/**
 * Installs from one repository after the other. One that fails doesn't stop the
 * rest, and the error names each that did.
 */
export async function installAll(picks: readonly SkillPick[]): Promise<void> {
  const failures: string[] = []
  for (const pick of picks) {
    try {
      await installSkills(pick)
    } catch (error) {
      if (picks.length === 1) throw error
      failures.push(`${describeSource(pick.source)}: ${errorMessage(error)}`)
    }
  }
  if (failures.length) throw new Error(failures.join("\n"))
}

/** Removes a skill from this computer and all of its agents. */
export function removeSkill(name: string): Promise<Skills> {
  return keep(callDesktop("remove_skill", { name }, skillsSchema))
}

/** Takes over what other computers added, changed and removed. */
export function applySyncedSkills(
  wanted: SyncedSkills,
  removed: string[]
): Promise<Skills> {
  return keep(callDesktop("sync_skills", { wanted, removed }, skillsSchema))
}

/** What other computers need to know of the skills here. */
export function toSyncedSkills(skills: readonly Skill[]): SyncedSkills {
  return Object.fromEntries(
    skills.map(({ name, description, source, commit }) => [
      name,
      { description, source, commit },
    ])
  )
}

/** The skills that wait to be allowed, with one download per repository. */
export function waitingPicks(skills: readonly Skill[]): SkillPick[] {
  const picks = new Map<string, SkillPick>()
  for (const { name, source, commit, status } of skills) {
    if (status !== "waiting" && status !== "updateWaiting") continue
    const key = `${source} ${commit}`
    const pick = picks.get(key) ?? { source, commit, names: [] }
    pick.names.push(name)
    picks.set(key, pick)
  }
  return [...picks.values()]
}

/** Links the skills for agents installed since the last launch. */
export function startSkills(): void {
  // Settings says when they can't be read.
  if (isTauri()) loadSkills().catch(() => undefined)
}
