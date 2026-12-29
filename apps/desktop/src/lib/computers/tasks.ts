import { askComputer, fetchComputers } from "@/lib/computers/commands"
import { placeOfFolder } from "@/lib/computers/place"
import { errorMessage } from "@/lib/errors"
import {
  type Choice,
  chooseAccess,
  type Target,
} from "@/lib/orchestration/targets"
import { workFolder } from "@/lib/worktrees/workspace"
import type { Access, Conversation } from "@/models/chat"
import type { ComputerDetails, ComputerRef } from "@/models/computer"

type ListedComputer = ComputerRef & {
  /** Why it can't be used right now. */
  problem?: string
} & Partial<ComputerDetails>

/** Lists the paired computers with what each has, for an agent to pick one. */
export async function listComputers(): Promise<ListedComputer[]> {
  const computers = await fetchComputers()
  return Promise.all(
    computers.map(async ({ id, name }) => {
      try {
        return { id, name, ...(await askComputer(id, "describe", {})) }
      } catch (error) {
        return { id, name, problem: errorMessage(error) }
      }
    })
  )
}

/** Finds a paired computer by its id or its name. */
export async function findComputer(wanted: string): Promise<ComputerRef> {
  const computers = await fetchComputers()
  const word = wanted.trim().toLowerCase()
  const named = computers.filter(({ name }) => name.toLowerCase() === word)
  const found = computers.find(({ id }) => id === wanted) ?? named[0]
  if (!found) {
    const names = computers.map(({ name }) => name).join(", ")
    throw new Error(
      `There is no paired computer ${JSON.stringify(wanted)}. ${names ? `There is: ${names}.` : "The person can pair one in Settings → Remote access."}`
    )
  }
  if (named.length > 1 && found.id !== wanted) {
    throw new Error("Several computers have that name. Use an id.")
  }
  return { id: found.id, name: found.name }
}

interface Wanted {
  target: Target
  access?: Access
}

/**
 * Asks a computer whether it can do a task for a chat, and with which model.
 * One it doesn't have is an error, never swapped (FR-OR-3).
 */
export async function chooseAway(
  computer: ComputerRef,
  chat: Conversation,
  own: Choice,
  { target, access }: Wanted
): Promise<Choice> {
  const folder = workFolder(chat)
  const provider = target.provider ?? own.model.agent
  const isOwn = provider === own.model.agent && !target.model
  const allowed = chooseAccess(access, own.access)
  const { model, effort } = await askComputer(computer.id, "prepare", {
    place: folder ? await placeOfFolder(folder) : undefined,
    target: {
      provider,
      model: isOwn ? own.model.cliId : target.model,
      effort: target.effort ?? (isOwn ? own.effort : undefined),
    },
  })
  if (!model)
    throw new Error(`${computer.name} didn’t say which model it uses.`)
  return { model, effort, access: allowed }
}
