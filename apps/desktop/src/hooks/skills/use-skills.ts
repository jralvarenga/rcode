import {
  type UseMutationResult,
  type UseQueryResult,
  useMutation,
  useQuery,
} from "@tanstack/react-query"
import { isTauri } from "@tauri-apps/api/core"

import { parseRepository } from "@/lib/projects/repository"
import {
  installSkills,
  readSkillSource,
  removeSkill,
  type SkillPick,
  skillsOptions,
} from "@/lib/skills/skills"
import type { SkillSource, Skills } from "@/models/skills"

/** The skills on this computer, rcode's and the rest. */
export function useSkills(): UseQueryResult<Skills> {
  return useQuery({ ...skillsOptions, enabled: isTauri() })
}

type ReadSource = SkillSource & { source: string }

/** Finds the skills of the repository someone typed, in any form git uses. */
export function useSkillSource(): UseMutationResult<ReadSource, Error, string> {
  return useMutation({
    mutationFn: async (text: string) => {
      const repository = parseRepository(text)
      if (!repository) {
        throw new Error(
          "That isn’t a repository. Use owner/name for GitHub, or an https or SSH link."
        )
      }
      const { url } = repository
      const found = await readSkillSource(url)
      if (!found.skills.length) {
        throw new Error(
          "The repository has no skills. Each one is a folder with a SKILL.md file."
        )
      }
      return { ...found, source: url }
    },
    meta: { errorTitle: "Couldn’t find skills there" },
  })
}

/** Installs skills for every agent, one repository after the other. */
export function useInstallSkills(): UseMutationResult<
  void,
  Error,
  readonly SkillPick[]
> {
  return useMutation({
    mutationFn: async (picks: readonly SkillPick[]) => {
      for (const pick of picks) await installSkills(pick)
    },
    meta: { errorTitle: "Couldn’t install the skills" },
  })
}

/** Gets the latest version of a skill, and says whether there was a new one. */
export function useUpdateSkill(
  name: string
): UseMutationResult<boolean, Error, { source: string; commit: string }> {
  return useMutation({
    mutationFn: async ({ source, commit }) => {
      const { skills } = await installSkills({
        source,
        commit: null,
        names: [name],
      })
      return skills.find((skill) => skill.name === name)?.commit !== commit
    },
    meta: { errorTitle: `Couldn’t update ${name}` },
  })
}

/** Removes a skill from this computer, its agents and the synced settings. */
export function useRemoveSkill(
  name: string
): UseMutationResult<Skills, Error, void> {
  return useMutation({
    mutationFn: () => removeSkill(name),
    meta: { errorTitle: `Couldn’t remove ${name}` },
  })
}
