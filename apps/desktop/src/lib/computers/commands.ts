import { z } from "zod"

import {
  type Answer,
  type Method,
  type Payload,
  requests,
} from "@/lib/computers/requests"
import { callDesktop } from "@/lib/desktop"
import {
  type Computer,
  type ComputerCapacity,
  computerCapacitySchema,
  computerSchema,
  type Work,
  workSchema,
} from "@/models/computer"

/** Lists the computers paired with the one the chats are on. */
export function fetchComputers(): Promise<Computer[]> {
  return callDesktop("list_computers", {}, z.array(computerSchema))
}

/** Pairs with another computer by the link it shows. */
export function pairComputer(link: string): Promise<Computer> {
  return callDesktop("pair_computer", { link }, computerSchema)
}

export async function forgetComputer(id: string): Promise<void> {
  await callDesktop("forget_computer", { id }, z.null())
}

/** Asks the rcode of another computer something. */
export async function askComputer<M extends Method>(
  id: string,
  method: M,
  payload: Payload<M>
): Promise<Answer<M>> {
  // TypeScript can't tell that a method's schema is the one of its answer.
  const schema = requests[method].answer as unknown as z.ZodType<Answer<M>>
  return callDesktop("ask_computer", { id, method, payload }, schema)
}

/** What this computer is called. */
export function fetchComputerName(): Promise<string> {
  return callDesktop("workspace_machine", {}, z.string())
}

/** Which repository a folder is of, or `null` without a remote. */
export function fetchRepository(folder: string): Promise<string | null> {
  return callDesktop("repository_key", { folder }, z.string().nullable())
}

interface Packing {
  /** Whether to take along what isn't committed. */
  withChanges: boolean
  /** A commit the other computer has. */
  since?: string
}

/** Packs a folder's work for a computer with the same repository. */
export function packWork(
  folder: string,
  { withChanges, since }: Packing
): Promise<Work> {
  return callDesktop(
    "pack_work",
    { folder, withChanges, since: since ?? null },
    workSchema
  )
}

const receivedSchema = z.object({
  branch: z.string(),
  /** Whether it wasn't there before. */
  isNew: z.boolean(),
})

/** Makes a branch of packed work, or brings the one that is there up to date. */
export async function receiveWork(
  folder: string,
  work: Work,
  branch: string,
  commitsChanges: boolean
): Promise<z.infer<typeof receivedSchema>> {
  return callDesktop(
    "receive_work",
    { folder, work, branch, commitsChanges },
    receivedSchema
  )
}

/** Puts what wasn't committed in a checkout that was just made. */
export async function applyWork(
  folder: string,
  changes: string
): Promise<void> {
  await callDesktop("apply_work", { folder, changes }, z.null())
}

/** Suggests concrete host aliases from the login user's OpenSSH config. */
export function fetchSshAliases(): Promise<string[]> {
  return callDesktop("ssh_aliases", {}, z.array(z.string()))
}

/** Opens a managed SSH connection and pairs its rcode. */
export function pairSshComputer(host: string): Promise<Computer> {
  return callDesktop("pair_ssh_computer", { host }, computerSchema)
}

/** Samples resources on the machine that currently hosts the chats. */
export function fetchCapacity(): Promise<ComputerCapacity> {
  return callDesktop("computer_capacity", {}, computerCapacitySchema)
}
