import { isTauri } from "@tauri-apps/api/core"

import {
  clip,
  delegatesOf,
  finalAnswer,
  isOver,
  MAX_ANSWER,
  taskStatus,
} from "@/lib/chat/delegates"
import { openChat } from "@/lib/chat/history"
import { changeLimit } from "@/lib/chat/organize"
import {
  resumeLimited,
  retry,
  sendPrompt,
  startChat,
  useChatStore,
} from "@/lib/chat/store"
import { stopWatches } from "@/lib/chat/watches/runner"
import { errorMessage, showError } from "@/lib/errors"
import { stopWork } from "@/lib/orchestration/runner"
import { isMissed, nextRun } from "@/lib/orchestration/schedule"
import { runScript } from "@/lib/projects/scripts"
import { fillIn } from "@/lib/workflows/definition"
import {
  answerApproval,
  beginStep,
  type CurrentStep,
  cancelRun,
  completeStep,
  createRun,
  currentStep,
  failStep,
  isEnded,
  pauseRun,
  pickNext,
  resumeRun,
  retryStep,
  startRun,
} from "@/lib/workflows/engine"
import {
  addRun,
  changeRun,
  changeWorkflow,
  getRun,
  getWorkflow,
  loadWorkflows,
  pruneRuns,
  removeWorkflow,
  useWorkflowStore,
} from "@/lib/workflows/store"
import {
  fetchOpenPullRequests,
  restoreWorktree,
} from "@/lib/worktrees/commands"
import type { Conversation, Prompt } from "@/models/chat"
import type {
  AgentStep,
  ScriptStep,
  Workflow,
  WorkflowRun,
  WorkflowTrigger,
} from "@/models/workflow"

/** How often it looks for what is due. A timer until then would drift asleep. */
const LOOK_EVERY_MS = 15_000
/** How often GitHub is asked for new pull requests. */
const PULL_REQUESTS_EVERY_MS = 60_000
/** Runs of one workflow that aren't over, the queued ones included. */
const MAX_UNFINISHED = 20

const CUT_OFF =
  "rcode closed while this ran, so it may have done part of its work. Look at what it did before you resume."
const GO_ON =
  "Go on with your step from where you left off. Look at what is already done first, and don't repeat it."

let isStarted = false
/** While rcode quits, runs stay as they are for the next launch. */
let isHeld = false
/** Runs being moved on now, and those to look at again after that. */
const driving = new Set<string>()
const again = new Set<string>()
/** Chats this launch started or read, so how they end is news. */
const followed = new Set<string>()
/** Scripts at work, by run. */
const scripts = new Set<string>()
/** What scripts ended with, until it's saved. */
const results = new Map<string, (run: WorkflowRun) => WorkflowRun>()
/** Runs whose problem was told, so a look every few seconds stays quiet. */
const told = new Set<string>()
/** Triggers being handled, so a slow one isn't taken for none. */
const triggering = new Set<string>()
let pullRequestsReadAt = 0

/** Reads what was saved and goes on with every run from its last step. */
export async function startWorkflows(): Promise<void> {
  if (isStarted || !isTauri()) return
  isStarted = true
  try {
    await loadWorkflows()
  } catch (error) {
    isStarted = false
    throw error
  }
  useChatStore.subscribe((state, before) => {
    if (state.chats === before.chats) return
    for (const run of useWorkflowStore.getState().runs) {
      if (run.status !== "running") continue
      const chatId = currentStep(run)?.state.chatId
      if (!chatId || state.chats[chatId] === before.chats[chatId]) continue
      // What ends a reply also sends what waited, so look once that is done.
      setTimeout(() => void drive(run.id), 0)
    }
  })
  setInterval(look, LOOK_EVERY_MS)
  window.addEventListener("focus", look)
  look()
}

/** Tries again after they couldn't be read. */
export function retryWorkflows(): Promise<{ error: unknown }> {
  return startWorkflows().then(
    () => ({ error: null }),
    (error: unknown) => ({ error })
  )
}

/** Starts what is due and moves on every run that can. */
function look(): void {
  if (isHeld) return
  const { workflows, runs } = useWorkflowStore.getState()
  for (const workflow of workflows) {
    if (workflow.isEnabled) runSchedules(workflow)
    void startNext(workflow.id)
  }
  void readPullRequests()
  for (const { id, status } of runs) if (status === "running") void drive(id)
}

/** Changes nothing anymore, because rcode is about to quit. */
export function holdWorkflows(holds = true): void {
  isHeld = holds
}

/** Says a problem once, until the same thing works again. */
async function attempt(
  id: string,
  title: string,
  work: () => Promise<void>
): Promise<void> {
  try {
    await work()
    told.delete(id)
  } catch (error) {
    if (!told.has(id)) showError(error, title)
    told.add(id)
  }
}

// --- Starting ---

interface Launch {
  origin: WorkflowRun["origin"]
  /** Names what starts it. The same key never starts a second run. */
  key?: string
  title?: string
  input?: string
}

/** Starts a workflow, or finds the run that the same key started before. */
export async function runWorkflow(
  id: string,
  { origin, key = crypto.randomUUID(), title, input }: Launch
): Promise<WorkflowRun> {
  const workflow = getWorkflow(id)
  if (!workflow) throw new Error("This workflow was deleted.")
  const own = useWorkflowStore
    .getState()
    .runs.filter(({ workflowId }) => workflowId === id)
  const known = own.find((run) => run.key === key)
  if (known) return known
  if (own.filter((run) => !isEnded(run)).length >= MAX_UNFINISHED) {
    throw new Error(
      `“${workflow.title}” has ${MAX_UNFINISHED} runs that aren’t over. Finish or cancel some first.`
    )
  }
  const now = Date.now()
  const run = createRun(workflow, {
    id: crypto.randomUUID(),
    key,
    origin,
    title,
    input,
    now,
  })
  await addRun(run)
  await startNext(id)
  return getRun(run.id) ?? run
}

/** Lets runs that wait for another one of their workflow begin. */
function startNext(workflowId: string): Promise<void> {
  const title = `Couldn’t start “${getWorkflow(workflowId)?.title}”`
  return attempt(`next:${workflowId}`, title, async () => {
    for (;;) {
      const next = pickNext(useWorkflowStore.getState().runs, workflowId)
      if (!next || isHeld) return
      await changeRun(next.id, startRun)
      void drive(next.id)
    }
  })
}

function runSchedules(workflow: Workflow): void {
  const now = Date.now()
  for (const [index, trigger] of workflow.triggers.entries()) {
    if (trigger.type !== "schedule") continue
    const { nextRunAt: due, schedule } = trigger
    const id = `${workflow.id}:${index}`
    if (due === undefined || due > now || triggering.has(id)) continue
    triggering.add(id)
    void attempt(id, `Couldn’t run “${workflow.title}”`, async () => {
      const isBusy = useWorkflowStore
        .getState()
        .runs.some(
          (run) =>
            run.workflowId === workflow.id &&
            run.origin === "schedule" &&
            run.key !== `schedule:${index}:${due}` &&
            !isEnded(run)
        )
      if (!isMissed(schedule, due, now) && !isBusy) {
        // Its key keeps it from running twice when rcode closes before the
        // next time is saved.
        await runWorkflow(workflow.id, {
          origin: "schedule",
          key: `schedule:${index}:${due}`,
        })
      }
      await changeTrigger(workflow.id, index, trigger, {
        ...trigger,
        nextRunAt: nextRun(schedule, now, due),
      })
    }).finally(() => triggering.delete(id))
  }
}

/** Notes how far a trigger got, unless it was changed in the meantime. */
async function changeTrigger(
  workflowId: string,
  index: number,
  before: WorkflowTrigger,
  after: WorkflowTrigger
): Promise<void> {
  await changeWorkflow(workflowId, (workflow) =>
    workflow.triggers[index] === before
      ? { ...workflow, triggers: workflow.triggers.with(index, after) }
      : workflow
  )
}

/** Starts the workflows that wait for new pull requests. */
async function readPullRequests(): Promise<void> {
  const now = Date.now()
  if (now - pullRequestsReadAt < PULL_REQUESTS_EVERY_MS) return
  const waiting = useWorkflowStore
    .getState()
    .workflows.flatMap((workflow) =>
      workflow.isEnabled && workflow.folder
        ? workflow.triggers.flatMap((trigger, index) =>
            trigger.type === "pullRequest"
              ? [{ workflow, folder: workflow.folder ?? "", trigger, index }]
              : []
          )
        : []
    )
  if (!waiting.length) return
  pullRequestsReadAt = now
  for (const folder of new Set(waiting.map(({ folder }) => folder))) {
    const group = waiting.filter((one) => one.folder === folder)
    await attempt(
      `pull-requests:${folder}`,
      `Couldn’t look for new pull requests for “${group[0]?.workflow.title}”`,
      async () => {
        const open = await fetchOpenPullRequests(folder)
        for (const { workflow, trigger, index } of group) {
          await startForPullRequests(workflow, trigger, index, open)
        }
      }
    )
  }
}

async function startForPullRequests(
  { id }: Workflow,
  trigger: Extract<WorkflowTrigger, { type: "pullRequest" }>,
  index: number,
  open: Awaited<ReturnType<typeof fetchOpenPullRequests>>
): Promise<void> {
  const latest = Math.max(trigger.after ?? 0, ...open.map((one) => one.number))
  const { after } = trigger
  if (after !== undefined) {
    // Anyone can open one from a fork, and its text would reach an agent.
    let last = trigger
    const added = open
      .filter((one) => one.number > after && !one.isCrossRepository)
      .toSorted((a, b) => a.number - b.number)
    for (const { number, title, url } of added) {
      if (isHeld || !getWorkflow(id)?.isEnabled) return
      await runWorkflow(id, {
        origin: "pullRequest",
        key: `pull-request:${url}`,
        title: `#${number} ${title}`,
        input: url,
      })
      const next = { ...last, after: number }
      await changeTrigger(id, index, last, next)
      last = next
    }
    trigger = last
  }
  if (latest !== trigger.after) {
    await changeTrigger(id, index, trigger, { ...trigger, after: latest })
  }
}

// --- Moving on ---

/** Moves a run on as far as it goes now. Asking again meanwhile is fine. */
export async function drive(id: string): Promise<void> {
  if (driving.has(id)) {
    again.add(id)
    return
  }
  driving.add(id)
  const title = `Couldn’t go on with “${getRun(id)?.title}”`
  await attempt(id, title, async () => {
    do {
      again.delete(id)
      while (await moveOn(id));
    } while (again.has(id))
  }).finally(() => {
    driving.delete(id)
    again.delete(id)
  })
  const run = getRun(id)
  if (run && isEnded(run)) await release(run)
}

/** Makes room for the next run after one is over. */
async function release({ workflowId, title }: WorkflowRun): Promise<void> {
  await startNext(workflowId)
  await attempt(`prune:${workflowId}`, `Couldn’t tidy up “${title}”`, () =>
    pruneRuns(workflowId)
  )
}

/** Does the next thing of a run. Returns whether there may be more. */
async function moveOn(id: string): Promise<boolean> {
  const result = results.get(id)
  if (result) {
    await changeRun(id, result)
    results.delete(id)
    endScript(id)
    return true
  }
  const run = getRun(id)
  if (isHeld || run?.status !== "running") return false
  const at = currentStep(run)
  if (!at) return false
  const { step, state } = at
  const isDue = state.wakeAt !== undefined && state.wakeAt <= Date.now()
  switch (state.status) {
    case "pending":
      return begin(run, at)
    case "failed":
      if (!isDue) return false
      await changeRun(id, (run) => retryStep(run, step.id))
      return true
    case "waiting":
      if (step.kind !== "wait" || !isDue) return false
      await changeRun(id, (run) => completeStep(run, step.id, "", Date.now()))
      return true
    case "running":
      if (step.kind === "agent") return follow(run, step, state.chatId)
      if (scripts.has(id)) return false
      await changeRun(id, (run) =>
        failStep(run, step.id, {
          error: CUT_OFF,
          canRetry: true,
          now: Date.now(),
        })
      )
      return true
    default:
      return false
  }
}

/** Whether a run is still in the middle of a step, after waiting for a save. */
function isAt(id: string, stepId: string): boolean {
  const run = getRun(id)
  const at = run?.status === "running" ? currentStep(run) : undefined
  return !isHeld && at?.step.id === stepId && at.state.status === "running"
}

/** Starts a step, after saving that it does. */
async function begin(
  run: WorkflowRun,
  { step, state }: CurrentStep
): Promise<boolean> {
  const { id } = run
  if (step.kind === "agent") {
    if (state.chatId) await openChat(state.chatId)
    const known = state.chatId ? getChat(state.chatId) : undefined
    const chatId = known?.id ?? crypto.randomUUID()
    followed.add(chatId)
    const next = await changeRun(id, (run) =>
      beginStep(run, step.id, Date.now(), chatId)
    )
    if (!next || !isAt(id, step.id)) {
      // It never got to its agent, so the next look has to.
      followed.delete(chatId)
      return false
    }
    // It has done part of it, so it goes on instead of starting over.
    if (known) goOn(next, step, chatId)
    else launch(next, step, chatId)
    return true
  }
  if (step.kind === "script") {
    scripts.add(id)
    countScripts()
    try {
      await changeRun(id, (run) => beginStep(run, step.id, Date.now()))
    } catch (error) {
      endScript(id)
      throw error
    }
    if (isAt(id, step.id)) void execute(run, step)
    else endScript(id)
    return false
  }
  await changeRun(id, (run) => beginStep(run, step.id, Date.now()))
  return true
}

function getChat(id: string): Conversation | undefined {
  return useChatStore.getState().chats[id]
}

// --- Agents ---

function toPrompt(
  { id, title }: WorkflowRun,
  { model, effort, access }: AgentStep,
  text: string
): Prompt {
  return {
    id: crypto.randomUUID(),
    text,
    attachments: [],
    model,
    effort,
    access,
    sentBy: { kind: "workflow", id, title },
  }
}

/** Tells an agent what waits for its answer, and how to hold it back. */
function stepNote({ title, steps }: WorkflowRun, step: AgentStep): string {
  const place = `step ${steps.indexOf(step) + 1} of ${steps.length}`
  return `[You're ${place} of the workflow ${JSON.stringify(title)}, which goes on by itself once you finish. Do only this step. Your last message is its result, so make it complete. If the step can't be done as asked, or shouldn't go on, end that message with a line that starts with "BLOCKED:" and says why, and the workflow pauses for me.]`
}

function launch(run: WorkflowRun, step: AgentStep, chatId: string): void {
  const { worktree, branch, folder } = run
  startChat({
    chatId,
    title: `${step.title} · ${run.title}`,
    folder,
    workspace:
      run.workspace === "checkout"
        ? { kind: "checkout" }
        : worktree
          ? { kind: "worktree", path: worktree, branch }
          : { kind: "new" },
    prompt: toPrompt(
      run,
      step,
      `${fillIn(step.prompt, run)}\n\n${stepNote(run, step)}`
    ),
  })
}

/** Has an agent go on in its own chat, where it knows what it did already. */
function goOn(run: WorkflowRun, step: AgentStep, chatId: string): void {
  const chat = getChat(chatId)
  if (!chat || !isOver(taskStatus(chat))) return
  // The person may have finished it there with the agent.
  if (readOutcome(chat)?.output !== undefined) return
  const last = chat.turns.at(-1)
  if (chat.limit && last?.status === "failed") resumeLimited(chatId)
  else if (last?.prompt && !last.parts.length) retry(chatId)
  else sendPrompt(chatId, chat.folder, toPrompt(run, step, GO_ON), "queue")
}

type Outcome =
  | { output: string; error?: undefined }
  | { output?: undefined; error: string; canRetry: boolean }

/** How the work in a chat ended, or nothing while it goes on. */
function readOutcome(chat: Conversation): Outcome | undefined {
  const status = taskStatus(chat)
  if (!isOver(status)) return undefined
  // Agents it handed work to wake it when they end.
  const isHelped = delegatesOf(useChatStore.getState(), chat.id).some(
    (task) =>
      !task.archivedAt &&
      (task.delegation.isPending || !isOver(taskStatus(task)))
  )
  if (isHelped) return undefined
  const last = chat.turns.at(-1)
  if (status === "completed") {
    const answer = finalAnswer(last)
    const blocked = /(?:^|\n)[ *_]*BLOCKED:[ *_]*([^\n]*)\s*$/.exec(answer)
    return blocked
      ? {
          error: blocked[1]?.replace(/[ *_]+$/, "") || "The agent is blocked.",
          canRetry: false,
        }
      : { output: clip(answer) }
  }
  if (chat.limit && !chat.limit.isOver) {
    // It goes on by itself then, unless the person said not to.
    return chat.limit.resumes === false
      ? { error: "The plan limit was reached.", canRetry: false }
      : undefined
  }
  return status === "failed"
    ? { error: last?.error ?? "The agent failed.", canRetry: true }
    : { error: "Its agent was stopped.", canRetry: false }
}

/** Looks at the chat of the step a run is at, and notes how it ended. */
async function follow(
  run: WorkflowRun,
  step: AgentStep,
  chatId = ""
): Promise<boolean> {
  const { id } = run
  if (!followed.has(chatId)) {
    // The first look since rcode opened: whatever didn't finish was cut off.
    await openChat(chatId)
    if (!isAt(id, step.id)) return false
    followed.add(chatId)
    const chat = getChat(chatId)
    // It was saved that it starts, but it never did.
    if (!chat) launch(run, step, chatId)
    else if (
      readOutcome(chat)?.error !== undefined &&
      // One that ended by saying it's blocked said so to the person.
      chat.turns.at(-1)?.status !== "completed"
    ) {
      goOn(run, step, chatId)
    }
    return true
  }
  const chat = getChat(chatId)
  const outcome = chat
    ? readOutcome(chat)
    : { error: "Its chat was deleted.", canRetry: false }
  if (!outcome) {
    const limit = chat?.limit
    if (limit && !limit.isOver && limit.resumes === undefined) {
      changeLimit(chatId, { resumes: true })
    }
    return false
  }
  const now = Date.now()
  await changeRun(id, (run) =>
    outcome.error === undefined
      ? completeStep(run, step.id, outcome.output, now, {
          worktree: chat?.worktree,
          branch: chat?.branch,
        })
      : failStep(run, step.id, {
          error: outcome.error,
          canRetry: outcome.canRetry,
          now,
        })
  )
  return true
}

// --- Scripts ---

function countScripts(): void {
  useWorkflowStore.setState({ working: scripts.size })
}

function endScript(id: string): void {
  if (scripts.delete(id)) countScripts()
}

/** Runs a script, and keeps how it ended until that is saved. */
async function execute(run: WorkflowRun, step: ScriptStep): Promise<void> {
  const ended = await runIn(run, step).catch((error: unknown) => ({
    error: errorMessage(error),
    output: "",
  }))
  const now = Date.now()
  // The end of what it printed says how it went.
  const output = ended.output.trim().slice(-MAX_ANSWER)
  results.set(run.id, (run) =>
    ended.error === undefined
      ? completeStep(run, step.id, output, now)
      : failStep(run, step.id, {
          error: ended.error,
          output,
          canRetry: true,
          now,
        })
  )
  await drive(run.id)
}

async function runIn(
  { folder, workspace, worktree, branch }: WorkflowRun,
  { projectId, scriptId }: ScriptStep
): Promise<{ output: string; error?: string }> {
  if (!folder) throw new Error("It has no project folder to run in.")
  if (workspace === "worktree") {
    // Never in the project's own checkout instead.
    if (!worktree) throw new Error("Its worktree isn’t there.")
    await restoreWorktree(folder, worktree, branch)
  }
  const { output, success, timedOut } = await runScript({
    projectId,
    scriptId,
    projectFolder: folder,
    folder: worktree ?? folder,
  })
  if (success) return { output }
  const error = timedOut
    ? "The script took over two minutes and was stopped."
    : "The script failed."
  return { output, error }
}

// --- What the person says ---

/** Approves or turns down the step a run waits at. Only the person can. */
export async function answerRun(
  id: string,
  stepId: string,
  answer: { isApproved: boolean; note: string }
): Promise<void> {
  await changeRun(id, (run) => answerApproval(run, stepId, answer, Date.now()))
  await drive(id)
}

/** Goes on with a paused run, trying its failed step again. */
export async function resumeWorkflowRun(id: string): Promise<void> {
  const run = getRun(id)
  const chatId = run && currentStep(run)?.state.chatId
  // An agent that was stopped along with its run goes on, like after a restart.
  if (run?.status === "paused" && chatId) followed.delete(chatId)
  await changeRun(id, resumeRun)
  await drive(id)
}

/** Ends a run for good, and stops the agent that works on it. */
export async function cancelWorkflowRun(id: string): Promise<void> {
  const before = getRun(id)
  const after = await changeRun(id, (run) => cancelRun(run, Date.now()))
  if (!before || !after || isEnded(before)) return
  const chatId = currentStep(after)?.state.chatId
  const chat = chatId ? getChat(chatId) : undefined
  if (chatId && chat && !isOver(taskStatus(chat))) {
    // Or what waits would start it again.
    useChatStore.setState(({ chats }) => {
      const chat = chats[chatId]
      return chat
        ? { chats: { ...chats, [chatId]: { ...chat, queue: [] } } }
        : {}
    })
    stopWatches(chatId)
    stopWork(chatId)
  }
  if (chatId) changeLimit(chatId, { resumes: false })
  await release(after)
}

/** Pauses every run, along with their agents, which Stop Everything ends. */
export function pauseWorkflows(): void {
  for (const run of useWorkflowStore.getState().runs) {
    if (run.status !== "running") continue
    void attempt(`pause:${run.id}`, `Couldn’t pause “${run.title}”`, () =>
      changeRun(run.id, pauseRun).then(() => undefined)
    )
  }
}

/** Lets a workflow's triggers start it, or not. */
export async function enableWorkflow(
  id: string,
  isEnabled: boolean
): Promise<void> {
  await changeWorkflow(id, (workflow) => ({
    ...workflow,
    isEnabled,
    triggers: isEnabled ? workflow.triggers.map(armTrigger) : workflow.triggers,
  }))
}

/** Has a trigger count from now, so what passed while it was off is left out. */
export function armTrigger(trigger: WorkflowTrigger): WorkflowTrigger {
  return trigger.type === "schedule"
    ? { ...trigger, nextRunAt: nextRun(trigger.schedule, Date.now()) }
    : { type: "pullRequest" }
}

/** Deletes a workflow for good, after calling off its runs. */
export async function deleteWorkflow(id: string): Promise<void> {
  // Turned off first, so nothing starts it meanwhile.
  await enableWorkflow(id, false)
  const { runs } = useWorkflowStore.getState()
  // The ones that wait go first, or each end would start the next.
  const own = runs
    .filter((run) => run.workflowId === id && !isEnded(run))
    .toSorted(
      (a, b) => Number(b.status === "queued") - Number(a.status === "queued")
    )
  for (const run of own) await cancelWorkflowRun(run.id)
  await removeWorkflow(id)
}
