import { z } from "zod"
import { create } from "zustand"
import { persist } from "zustand/middleware"

import type { ComputerCapacity } from "@/models/computer"
import type { GitStatus } from "@/models/git"

export const HERE = "here"

export const loadPreferences = [
  { label: "Prefer", value: 100 },
  { label: "Normal", value: 50 },
  { label: "Less often", value: 25 },
  { label: "Manual only", value: 0 },
] as const

const weightSchema = z.union([
  z.literal(100),
  z.literal(50),
  z.literal(25),
  z.literal(0),
])
type Weight = z.infer<typeof weightSchema>

const settingsSchema = z.object({
  enabled: z.boolean(),
  weights: z.record(z.string(), weightSchema),
})

interface Settings extends z.infer<typeof settingsSchema> {
  setEnabled: (enabled: boolean) => void
  setWeight: (computer: string, weight: Weight) => void
}

/** Routing choices belong to this client, outside settings sync. */
export const useLoadBalancing = create<Settings>()(
  persist(
    (set) => ({
      enabled: false,
      weights: {},
      setEnabled: (enabled) => set({ enabled }),
      setWeight: (computer, weight) =>
        set(({ weights }) => ({ weights: { ...weights, [computer]: weight } })),
    }),
    {
      name: "rcode.load-balancing",
      merge: (saved, current) => ({
        ...current,
        ...settingsSchema.safeParse(saved).data,
      }),
    }
  )
)

interface Candidate {
  id: string
  capacity: ComputerCapacity
  receivedAt: number
  weight: number
}

/** Chooses by available CPU and memory, considering often-offline machines last. */
export function balancedComputer(
  candidates: readonly Candidate[],
  now: number
): string | undefined {
  let best: { id: string; score: number; stays: boolean } | undefined
  for (const { id, capacity, receivedAt, weight } of candidates) {
    const { cpuCount, cpuUtilization, availableMemoryBytes, totalMemoryBytes } =
      capacity
    const memory = availableMemoryBytes / totalMemoryBytes
    if (
      !(weight > 0 && Number.isFinite(weight)) ||
      receivedAt < now - 15_000 ||
      receivedAt > now + 5_000 ||
      cpuCount <= 0 ||
      !(cpuUtilization >= 0 && cpuUtilization < 0.95) ||
      !(memory > 0.05 && memory <= 1)
    ) {
      continue
    }
    const stays = capacity.alwaysOn !== false
    const score = weight * cpuCount * (1 - cpuUtilization) * memory
    if (!best || (stays === best.stays ? score > best.score : stays)) {
      best = { id, score, stays }
    }
  }
  return best?.id
}

const OPERATIONS = {
  merge: "a merge",
  rebase: "a rebase",
  cherryPick: "a cherry-pick",
  revert: "a revert",
} as const

function count(amount: number, one: string, many: string) {
  return `${amount} ${amount === 1 ? one : many}`
}

/**
 * What another computer won't have of this checkout, or nothing when it is
 * clean on its default branch, with every commit on its remote. A chat sent
 * elsewhere starts from the other computer's own checkout.
 */
export function checkoutLeftHere(
  git: GitStatus | null | undefined
): string | undefined {
  if (!git?.head || !git.branch || !git.defaultBranch) {
    return "This checkout couldn’t be read, so its work may not be on the other computer."
  }
  const left: string[] = []
  if (git.operation) left.push(`${OPERATIONS[git.operation]} in progress`)
  if (git.files.length)
    left.push(count(git.files.length, "uncommitted file", "uncommitted files"))
  if (git.branch !== git.defaultBranch) left.push(`the branch ${git.branch}`)
  if (!git.isPublished || !git.trackingKnown)
    left.push("commits that may not be on the remote")
  else if (git.ahead > 0)
    left.push(count(git.ahead, "unpushed commit", "unpushed commits"))
  if (!left.length) return undefined
  const listed =
    left.length === 1
      ? left[0]
      : `${left.slice(0, -1).join(", ")} and ${left.at(-1)}`
  return `The other computer won’t have ${listed}. It starts from its own ${git.defaultBranch}.`
}
