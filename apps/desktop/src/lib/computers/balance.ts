import { z } from "zod"
import { create } from "zustand"
import { persist } from "zustand/middleware"

import type { ComputerCapacity } from "@/models/computer"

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
