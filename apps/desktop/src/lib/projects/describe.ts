import { z } from "zod"
import { create } from "zustand"

import { answerRequest, openSession, sendTurn } from "@/lib/agents/session"
import { applyEvents, endTurn, startTurn } from "@/lib/chat/events"
import { toSettings } from "@/lib/chat/store"
import { callDesktop } from "@/lib/desktop"
import { describePrompt, findDocument } from "@/lib/projects/describe-prompt"
import { readDescription, saveDescription } from "@/lib/projects/description"
import { otherFolders } from "@/lib/projects/projects"
import type { SessionEvent } from "@/models/agents/session"
import type { ChatModel, Conversation } from "@/models/chat"
import type { Project } from "@/models/project"

export type Describing = {
  /** What the agent does, in the shape of a chat that nobody else sees. */
  work: Conversation
  project: Project
  path: string
  /** What the file held before, or `null` without one. */
  before: string | null
  /** The new text, when it waits for the person to accept it. */
  proposal?: string
  error?: string
}

type DescribeStore = {
  /** By project. They live outside the page, so leaving it stops nothing. */
  runs: Record<string, Describing>
}

export const useDescribeStore = create<DescribeStore>()(() => ({ runs: {} }))

interface Options {
  project: Project
  path: string
  before: string | null
  model: ChatModel
  effort: string | undefined
}

/**
 * Has an agent read all of a project's folders and write its description. The
 * first one is saved right away. One that would replace a text waits for the
 * person.
 */
export async function describeProject({
  project,
  path,
  before,
  model,
  effort,
}: Options): Promise<void> {
  const [folder] = project.folders
  const id = crypto.randomUUID()
  const now = Date.now()
  dismissDescribing(project.id)
  const work: Conversation = {
    id,
    title: project.name,
    updatedAt: new Date(now),
    folder,
    turns: [startTurn(model, now)],
    queue: [],
    requests: [],
  }
  setRun(project.id, { work, project, path, before })
  // Reading is all it may do. Whatever asks for more is turned down.
  const settings = toSettings({ model, effort, access: "ask" })
  try {
    await openSession({
      chatId: id,
      provider: model.agent,
      folder,
      otherFolders: otherFolders([project], folder),
      settings,
      followsChanges: false,
      onEvents: (events) => receive(project.id, id, events),
    })
    // It was stopped on the way.
    if (!isAtWork(project.id, id)) {
      endSession(id)
      return
    }
    const prompt = describePrompt({
      name: project.name,
      folders: project.folders,
      current: before,
    })
    await sendTurn(id, prompt, [], settings)
  } catch (error) {
    if (isAtWork(project.id, id)) fail(project.id, describe(error))
    endSession(id)
  }
}

/** Stops the agent, or forgets how it ended. */
export function dismissDescribing(projectId: string): void {
  const run = getRun(projectId)
  if (!run) return
  if (isRunning(run)) endSession(run.work.id)
  setRun(projectId, undefined)
}

/** Replaces the description with the one that waits. */
export async function acceptProposal(projectId: string): Promise<void> {
  const run = getRun(projectId)
  if (!run?.proposal) return
  const { project, path, proposal, before } = run
  try {
    await saveDescription(project, path, proposal, before)
    if (getRun(projectId) === run) setRun(projectId, undefined)
  } catch (error) {
    // Reads it again, so replacing what is there now is a choice.
    const current = await readDescription(project).catch(() => undefined)
    if (getRun(projectId) !== run) return
    setRun(projectId, {
      ...run,
      before: current ? current.text : before,
      error: describe(error),
    })
  }
}

export function isRunning({ work }: Describing): boolean {
  return work.turns.at(-1)?.status === "running"
}

function receive(
  projectId: string,
  workId: string,
  events: SessionEvent[]
): void {
  if (!isAtWork(projectId, workId)) return
  for (const event of events) {
    const id =
      event.type === "permission"
        ? event.request.id
        : event.type === "question" && event.id
    if (id) answerRequest(workId, id, { type: "deny" }).catch(() => undefined)
  }
  const run = getRun(projectId)
  if (!run) return
  const next = { ...run, work: applyEvents(run.work, events, Date.now()) }
  setRun(projectId, next)
  if (!isRunning(next)) void finish(projectId, next)
}

async function finish(projectId: string, run: Describing): Promise<void> {
  endSession(run.work.id)
  const turn = run.work.turns.at(-1)
  if (turn?.status !== "completed") {
    fail(projectId, turn?.error ?? "The agent stopped before it finished.")
    return
  }
  const proposal = findDocument(turn.parts, true)
  if (!proposal) {
    fail(projectId, "The agent finished without writing a description.")
    return
  }
  setRun(projectId, { ...run, proposal })
  // There is nothing to lose the first time.
  if (run.before === null) await acceptProposal(projectId)
}

function fail(projectId: string, error: string): void {
  const run = getRun(projectId)
  if (!run) return
  const work = endTurn(run.work, "failed", error, Date.now())
  setRun(projectId, { ...run, work, error })
}

/** Closes the agent and removes the folder its session had. */
function endSession(workId: string): void {
  callDesktop("delete_chat", { chatId: workId }, z.null()).catch(
    () => undefined
  )
}

function isAtWork(projectId: string, workId: string): boolean {
  const run = getRun(projectId)
  return run?.work.id === workId && isRunning(run)
}

function getRun(projectId: string): Describing | undefined {
  return useDescribeStore.getState().runs[projectId]
}

function setRun(projectId: string, run: Describing | undefined): void {
  useDescribeStore.setState(({ runs }) => {
    const { [projectId]: _replaced, ...others } = runs
    return { runs: run ? { ...others, [projectId]: run } : others }
  })
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
