import { isTauri } from "@tauri-apps/api/core"

import {
  clip,
  delegatesOf,
  finalAnswer,
  isOver,
  MAX_ANSWER,
  taskStatus,
} from "@/lib/chat/delegates"
import { openChat, startHistory } from "@/lib/chat/history"
import { isLimited } from "@/lib/chat/limits"
import { changeLimit } from "@/lib/chat/organize"
import {
  endSession,
  resumeLimited,
  retry,
  sendNext,
  sendPrompt,
  startChat,
  useChatStore,
} from "@/lib/chat/store"
import { isSubagentCall, runningSubagents } from "@/lib/chat/subagents"
import { stopWatches } from "@/lib/chat/watches/runner"
import { errorMessage, showError } from "@/lib/errors"
import { onLeaving } from "@/lib/host/host"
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
  stepAt,
  unfinishedSteps,
} from "@/lib/workflows/engine"
import {
  addRun,
  changeRun,
  changeWorkflow,
  flushWorkflows,
  getRun,
  getWorkflow,
  loadWorkflows,
  pruneRuns,
  removeWorkflow,
  useWorkflowStore,
} from "@/lib/workflows/store"
import { frame, makeTag, untrustedNote } from "@/lib/workflows/webhook"
import {
  fetchOpenPullRequests,
  restoreWorktree,
} from "@/lib/worktrees/commands"
import type { ChatTurn, Conversation, Prompt } from "@/models/chat"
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
/** How long an agent gets to go on by itself once its subagents are done. */
const SUBAGENT_GRACE_MS = 15_000

const CUT_OFF =
  "rcode closed while this ran, so it may have done part of its work. Look at what it did before you resume."
const GO_ON =
  "Go on with your step of the workflow from where you left off. Look at what is already done first, and don't repeat it. What you were waiting for may have been stopped, so don't count on it. If all of it is done, only answer with its result."

let isStarted = false
/** While rcode quits, runs stay as they are for the next launch. */
let isHeld = false
/** Runs being moved on now, and those to look at again after that. */
const driving = new Set<string>()
const again = new Set<string>()
/** Chats this launch started or read, so how they end is news. */
const followed = new Set<string>()
/** Scripts at work, by run. */
const scripts = new Map<string, string>()
/** What scripts ended with, until it's saved. */
const results = new Map<string, (run: WorkflowRun) => WorkflowRun>()
const scriptKey = (runId: string, stepId: string) =>
  JSON.stringify([runId, stepId])
const scriptWorks = (id: string) => [...scripts.values()].includes(id)
/** Runs whose problem was told, so a look every few seconds stays quiet. */
const told = new Set<string>()
/** Triggers being handled, so a slow one isn't taken for none. */
const triggering = new Set<string>()
/** Runs being added, by workflow and key, so asking twice at once finds one. */
const adding = new Map<string, Promise<WorkflowRun>>()
/** Runs being saved, by workflow. They count before the store has them. */
const saving = new Map<string, number>()
let pullRequestsReadAt = 0

/** Reads what was saved and goes on with every run from its last step. */
export async function startWorkflows(): Promise<void> {
  if (isStarted || !isTauri()) return
  isStarted = true
  try {
    // Runs go on in chats and projects that were saved.
    await startHistory()
    await loadWorkflows()
  } catch (error) {
    isStarted = false
    useWorkflowStore.setState({ isFailed: true })
    throw error
  }
  useChatStore.subscribe((state, before) => {
    if (state.chats === before.chats) return
    for (const run of useWorkflowStore.getState().runs) {
      if (run.status !== "running") continue
      const changed = unfinishedSteps(run).some(
        ({ state: { chatId } }) =>
          chatId && state.chats[chatId] !== before.chats[chatId]
      )
      if (!changed) continue
      // What ends a reply also sends what waited, so look once that is done.
      setTimeout(() => void drive(run.id), 0)
    }
  })
  // The next page goes on with them, from what is saved by then.
  onLeaving(async () => {
    holdWorkflows()
    await flushWorkflows()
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

/** A workflow has as many runs that aren't over as it may. */
export class TooManyRunsError extends Error {}

interface Launch {
  origin: WorkflowRun["origin"]
  /** Names what starts it. The same key never starts a second run. */
  key?: string
  title?: string
  input?: string
  hook?: WorkflowRun["hook"]
  access?: NonNullable<WorkflowRun["script"]>["access"]
}

/** Starts a workflow, or finds the run that the same key started before. */
export function runWorkflow(
  id: string,
  { key = crypto.randomUUID(), ...launch }: Launch
): Promise<WorkflowRun> {
  const name = `${id}:${key}`
  const known = adding.get(name)
  if (known) return known
  const added = start(id, { ...launch, key }).finally(() => adding.delete(name))
  adding.set(name, added)
  return added
}

async function start(
  id: string,
  { origin, key, title, input, hook, access }: Launch & { key: string }
): Promise<WorkflowRun> {
  const workflow = getWorkflow(id)
  if (!workflow) throw new Error("This workflow was deleted.")
  const own = useWorkflowStore
    .getState()
    .runs.filter(({ workflowId }) => workflowId === id)
  const known = own.find((run) => run.key === key)
  if (known) return known
  const unfinished = own.filter((run) => !isEnded(run)).length
  if (unfinished + (saving.get(id) ?? 0) >= MAX_UNFINISHED) {
    throw new TooManyRunsError(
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
    hook,
    access,
    now,
  })
  saving.set(id, (saving.get(id) ?? 0) + 1)
  try {
    await addRun(run)
  } finally {
    saving.set(id, (saving.get(id) ?? 1) - 1)
  }
  await startNext(id)
  return getRun(run.id) ?? run
}

/** Lets runs that wait for another one of their workflow begin. */
let starts = Promise.resolve()

function startNext(workflowId: string): Promise<void> {
  starts = starts.then(() => startQueued(workflowId))
  return starts
}

function startQueued(workflowId: string): Promise<void> {
  const title = `Couldn’t start “${getWorkflow(workflowId)?.title}”`
  return attempt(`next:${workflowId}`, title, async () => {
    for (;;) {
      const next = pickNext(
        useWorkflowStore.getState().runs,
        workflowId,
        // A cancelled run's script still works in the folder.
        ({ id }) => scriptWorks(id)
      )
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
          // One with no room for more runs must not hold back the others.
          await attempt(
            `pull-requests:${workflow.id}:${index}`,
            `Couldn’t run “${workflow.title}” for a new pull request`,
            () => startForPullRequests(workflow, trigger, index, open)
          )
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
  let last = trigger
  const { since } = trigger
  if (since === undefined) {
    await changeTrigger(id, index, trigger, armTrigger(trigger))
    return
  }
  // Told apart by when they were opened, so an old one that is opened again
  // isn't new. Anyone can open one from a fork, and its text would reach an
  // agent.
  const added = open
    .map((one) => ({ ...one, openedAt: Date.parse(one.createdAt) }))
    .filter((one) => one.openedAt > since && !one.isCrossRepository)
    .toSorted((a, b) => a.openedAt - b.openedAt || a.number - b.number)
  for (const { number, title, url, openedAt } of added) {
    if (isHeld || !getWorkflow(id)?.isEnabled) return
    await runWorkflow(id, {
      origin: "pullRequest",
      key: `pull-request:${url}`,
      title: `#${number} ${title}`,
      input: url,
    })
    const next = { ...last, since: openedAt }
    await changeTrigger(id, index, last, next)
    last = next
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
    try {
      do {
        again.delete(id)
        while (await moveOn(id));
      } while (again.has(id))
    } finally {
      // Right after the last look, or what asks in between is never looked at.
      driving.delete(id)
      again.delete(id)
    }
  })
  const run = getRun(id)
  if (run && isEnded(run)) await release(run)
}

/** Makes room for the next run after one is over. */
async function release({ workflowId, title }: WorkflowRun): Promise<void> {
  await startNext(workflowId)
  for (const { id } of useWorkflowStore.getState().workflows) {
    if (id !== workflowId) await startNext(id)
  }
  await attempt(`prune:${workflowId}`, `Couldn’t tidy up “${title}”`, () =>
    pruneRuns(workflowId)
  )
}

/** Does the next thing of a run. Returns whether there may be more. */
async function moveOn(id: string): Promise<boolean> {
  for (const [key, running] of scripts) {
    if (running !== id) continue
    const result = results.get(key)
    if (!result) continue
    await changeRun(id, result)
    results.delete(key)
    endScript(key)
    return true
  }
  const run = getRun(id)
  if (isHeld || run?.status !== "running") return false
  if (run.script) {
    const { canProgress, progressScript } = await import(
      "@/lib/workflows/script/progress"
    )
    const next = canProgress(run) ? await progressScript(run, Date.now()) : run
    if (next !== run) {
      await changeRun(id, (current) =>
        current === run && !isHeld ? next : current
      )
      return !isHeld
    }
    const unfinished = unfinishedSteps(run)
    for (const at of unfinished) {
      if (at.step.kind === "checkpoint") continue
      if (
        at.step.kind === "script" &&
        at.step.approvalId &&
        stepAt(run, at.step.approvalId)?.state.status !== "completed"
      )
        continue
      if (
        run.workspace === "worktree" &&
        !run.worktree &&
        at.state.status === "pending"
      ) {
        const settingUp = unfinished.some(
          ({ step, state }) =>
            step.kind === "agent" &&
            (state.status === "running" ||
              (at.step.kind === "script" && state.status === "pending"))
        )
        if (
          settingUp &&
          (at.step.kind === "agent" || at.step.kind === "script")
        )
          continue
      }
      if (await moveStep(run, at)) return true
    }
    return false
  }
  const at = currentStep(run)
  return at ? moveStep(run, at) : false
}

async function moveStep(run: WorkflowRun, at: CurrentStep): Promise<boolean> {
  const { id } = run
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
      if (scripts.has(scriptKey(id, step.id))) return false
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
  const at =
    run?.status === "running"
      ? run.script
        ? stepAt(run, stepId)
        : currentStep(run)
      : undefined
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
    const key = scriptKey(id, step.id)
    scripts.set(key, id)
    countScripts()
    try {
      await changeRun(id, (run) => beginStep(run, step.id, Date.now()))
    } catch (error) {
      endScript(key)
      throw error
    }
    if (isAt(id, step.id)) void execute(run, step)
    else endScript(key)
    return Boolean(run.script)
  }
  await changeRun(id, (run) => beginStep(run, step.id, Date.now()))
  return true
}

function getChat(id: string): Conversation | undefined {
  return useChatStore.getState().chats[id]
}

// --- Agents ---

function toPrompt(
  run: WorkflowRun,
  { model, effort, access }: AgentStep,
  text: string,
  promptId: string = crypto.randomUUID()
): Prompt {
  return {
    id: promptId,
    text,
    attachments: [],
    model,
    effort,
    access,
    sentBy: {
      kind: "workflow",
      id: run.id,
      title: run.script && run.hook ? "Workflow" : run.title,
    },
  }
}

/** Tells an agent what waits for its answer, and how to hold it back. */
function stepNote(run: WorkflowRun, step: AgentStep): string {
  const { title, steps } = run
  // A script's titles can come from a webhook, so its agents don't get them.
  const showTitles = !run.script || !run.hook
  const place = !run.script
    ? `step ${steps.indexOf(step) + 1} of ${steps.length}`
    : showTitles
      ? `step ${JSON.stringify(step.title)}`
      : "a step"
  const format = step.resultSchema
    ? ` Your last reply must be only JSON matching this schema: ${step.resultSchema}.`
    : ""
  return `[You're ${place} of the workflow${showTitles ? ` ${JSON.stringify(title)}` : ""}, which goes on by itself once you finish. Do only this step. Your last message is its result, so make it complete.${format} If the step can't be done as asked, or shouldn't go on, end that message with a line that starts with "BLOCKED:" and says why, and the workflow pauses for me.]`
}

function agentBrief(run: WorkflowRun, step: AgentStep): string {
  if (!run.script) return fillIn(step.prompt, run, { isPrompt: true })
  if (step.data === undefined) return step.prompt
  const tag = run.hook?.tag ?? makeTag()
  return `${step.prompt}\n\n${frame(step.data, tag)}\n\n${untrustedNote(tag, "provided as workflow data")}`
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
      `${agentBrief(run, step)}\n\n${stepNote(run, step)}`
    ),
  })
}

/** Has an agent go on in its own chat, where it knows what it did already. */
function goOn(run: WorkflowRun, step: AgentStep, chatId: string): void {
  const chat = getChat(chatId)
  if (!chat) return
  if (isLimited(chat.limit)) {
    // Sent now, it would wait along with what is sent at the reset.
    changeLimit(chatId, { resumes: true })
    return
  }
  const last = chat.turns.at(-1)
  if (chat.queue.length && last?.status !== "failed") {
    // Nothing else sends what waited when its agent was cut off. The step goes
    // on once that is answered.
    const isOnlyNews = chat.queue.every(({ watch }) => watch)
    sendNext(chatId)
    // What a task or a watch found isn't what it was asked, and its answer to
    // that isn't the step's result.
    if (isOnlyNews) askAgain()
    return
  }
  // One that is at work is told once it ends.
  if (!isOver(taskStatus(chat))) return
  if (last?.status !== "completed" && isAskedBy(chat, run)) {
    if (chat.limit && last?.status === "failed") {
      resumeLimited(chatId)
      return
    }
    if (last?.prompt && !last.parts.length) {
      retry(chatId)
      return
    }
  }
  askAgain()

  function askAgain(): void {
    const text = `${GO_ON}\n\n${stepNote(run, step)}`
    sendPrompt(chatId, chat?.folder, toPrompt(run, step, text), "queue")
  }
}

/**
 * Whether the last message of a chat came from this run. What rcode or its CLI
 * told the agent meanwhile is part of the same work.
 */
function isAskedBy(chat: Conversation, { id }: WorkflowRun): boolean {
  const sender = lastAsked(chat)?.prompt?.sentBy
  return sender?.kind === "workflow" && sender.id === id
}

/** The last turn somebody asked for, instead of what rcode found out. */
function lastAsked({ turns }: Conversation): ChatTurn | undefined {
  return turns.findLast(({ prompt }) => prompt && !prompt.watch)
}

type Outcome =
  | { kind: "done"; output: string }
  | { kind: "failed"; error: string; canRetry: boolean }
  /** What it wrote last isn't the step's result, so it has to go on. */
  | { kind: "unfinished" }

/** A line that says the step can't go on, however it's marked up. */
const BLOCKED = /(?:^|\n)[\s>#*_`~.\d-]*BLOCKED[*_`]*:([\s\S]*)$/

/** How the work in a chat ended, or nothing while it goes on. */
function readOutcome(
  run: WorkflowRun,
  chat: Conversation
): Outcome | undefined {
  if (chat.movedTo) {
    return {
      kind: "failed",
      error: `Its chat moved to ${chat.movedTo.name}.`,
      canRetry: false,
    }
  }
  const status = taskStatus(chat)
  if (!isOver(status) || runningSubagents(chat).length) return undefined
  // Agents it handed work to wake it when they end.
  const tasks = delegatesOf(useChatStore.getState(), chat.id)
  const isHelped = tasks.some(
    (task) =>
      !task.archivedAt &&
      (task.delegation.isPending || !isOver(taskStatus(task)))
  )
  if (isHelped) return undefined
  const last = chat.turns.at(-1)
  if (status === "completed") {
    // The answer to something the person asked in between.
    if (!isAskedBy(chat, run)) return { kind: "unfinished" }
    const answeredAt = last?.endedAt ?? Number.POSITIVE_INFINITY
    const calledOffAt = Math.max(
      chat.taskDeletedAt ?? 0,
      ...tasks.map(({ delegation }) => delegation.canceledAt ?? 0),
      ...(chat.watches ?? []).map(({ status, endedAt }) =>
        status === "stopped" ? (endedAt ?? 0) : 0
      )
    )
    // What it waited for was stopped and nobody told it, also when it answered
    // to something else since.
    if (calledOffAt > (lastAsked(chat)?.startedAt ?? 0))
      return { kind: "unfinished" }
    const subagentsEndedAt = lastSubagentEnd(chat.turns)
    if (subagentsEndedAt > answeredAt) {
      // Its answer came before theirs. Some CLIs go on by themselves then.
      return Date.now() - subagentsEndedAt < SUBAGENT_GRACE_MS
        ? undefined
        : { kind: "unfinished" }
    }
    // One that ended during this reply can start another.
    if (
      subagentsEndedAt > (last?.startedAt ?? 0) &&
      Date.now() - answeredAt < SUBAGENT_GRACE_MS
    ) {
      return undefined
    }
    const answer = finalAnswer(last)
    const reason = BLOCKED.exec(answer)?.[1]
    if (reason === undefined) return { kind: "done", output: answer }
    return {
      kind: "failed",
      error:
        reason.replace(/^[\s*_`]+|[\s*_`]+$/g, "") || "The agent is blocked.",
      canRetry: false,
    }
  }
  if (chat.limit && !chat.limit.isOver) {
    // It goes on by itself then, unless the person said not to.
    return chat.limit.resumes === false
      ? {
          kind: "failed",
          error: "The plan limit was reached.",
          canRetry: false,
        }
      : undefined
  }
  return status === "failed"
    ? {
        kind: "failed",
        error: last?.error ?? "The agent failed.",
        canRetry: true,
      }
    : { kind: "failed", error: "Its agent was stopped.", canRetry: false }
}

/** When the last subagent of some replies ended, or 0 when they had none. */
function lastSubagentEnd(turns: readonly ChatTurn[]): number {
  const ends = turns.flatMap(({ parts }) =>
    parts.flatMap((part) =>
      part.type === "tool" && isSubagentCall(part) ? (part.endedAt ?? 0) : []
    )
  )
  return Math.max(0, ...ends)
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
      // With a server, its agent went on while the page changed.
      chat.turns.at(-1)?.status !== "running" &&
      (chat.queue.length ||
        // One that ended by saying it's blocked said so to the person.
        (chat.turns.at(-1)?.status !== "completed" &&
          readOutcome(run, chat)?.kind === "failed"))
    ) {
      goOn(run, step, chatId)
    }
    return true
  }
  const chat = getChat(chatId)
  let outcome: Outcome | undefined = chat
    ? readOutcome(run, chat)
    : { kind: "failed", error: "Its chat was deleted.", canRetry: false }
  const place = { worktree: chat?.worktree, branch: chat?.branch }
  if (outcome?.kind === "unfinished") {
    goOn(run, step, chatId)
    return false
  }
  if (!outcome) {
    const limit = chat?.limit
    if (limit && !limit.isOver && limit.resumes === undefined) {
      changeLimit(chatId, { resumes: true })
    }
    if (place.worktree && !run.worktree) {
      // Known from here on, so nothing deletes it if the run pauses.
      await changeRun(id, (run) => ({ ...run, ...place }))
    }
    return false
  }
  if (outcome.kind === "done" && step.resultSchema) {
    const { agentResultSchema, checkAgentResult } = await import(
      "@/lib/workflows/script/calls"
    )
    try {
      const schema = agentResultSchema(run, step.id)
      if (!schema) throw new Error("The agent's result schema is missing.")
      outcome = {
        kind: "done",
        output: checkAgentResult(outcome.output, schema),
      }
    } catch (error) {
      const reason = errorMessage(error)
      if (chat && (await askForCorrection(run, step, chat, reason)))
        return false
      outcome = { kind: "failed", error: reason, canRetry: true }
    }
  } else if (outcome.kind === "done") {
    outcome = { kind: "done", output: clip(outcome.output) }
  }
  const finished = outcome
  const now = Date.now()
  await changeRun(id, (run) => {
    // Paused or cancelled meanwhile, along with its agent.
    if (run.status !== "running") return run
    return finished.kind === "done"
      ? completeStep(run, step.id, finished.output, now, place)
      : failStep(run, step.id, { ...finished, now })
  })
  return true
}

/** Reserves one correction for this attempt, reusing its prompt ID on recovery. */
async function askForCorrection(
  run: WorkflowRun,
  step: AgentStep,
  chat: Conversation,
  reason: string
): Promise<boolean> {
  const at = stepAt(run, step.id)
  if (at?.state.status !== "running") return false
  const promptId = at.state.correctionId ?? crypto.randomUUID()
  if (chat.turns.some(({ prompt }) => prompt?.id === promptId)) return false
  if (chat.queue.some(({ id }) => id === promptId)) return true
  const after = chat.turns.at(-1)?.id
  if (at.state.correctionId && at.state.correctionAfter !== after) return false
  if (!at.state.correctionId) {
    await changeRun(run.id, (current) =>
      current === run
        ? {
            ...current,
            states: current.states.with(at.index, {
              ...at.state,
              correctionId: promptId,
              correctionAfter: after,
            }),
          }
        : current
    )
  }
  if (!isAt(run.id, step.id)) return true
  const current = getRun(run.id)
  if (
    current &&
    stepAt(current, step.id)?.state.correctionId === promptId &&
    getChat(chat.id)?.turns.at(-1)?.id === after
  ) {
    const text = `Your result could not be read. ${reason} Correct the result and reply with the JSON.\n\n${stepNote(run, step)}`
    sendPrompt(
      chat.id,
      chat.folder,
      toPrompt(run, step, text, promptId),
      "queue"
    )
  }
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
  results.set(scriptKey(run.id, step.id), (run) =>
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
  run: WorkflowRun,
  { id, projectId, scriptId, expectedCommand }: ScriptStep
): Promise<{ output: string; error?: string }> {
  const { folder, workspace, worktree, branch } = run
  if (!folder) throw new Error("It has no project folder to run in.")
  if (workspace === "worktree") {
    // Never in the project's own checkout instead.
    if (!worktree) throw new Error("Its worktree isn’t there.")
    await restoreWorktree(folder, worktree, branch)
  }
  if (run.script && !isAt(run.id, id))
    return { output: "", error: "The run stopped before its command started." }
  const { output, success, timedOut } = await runScript({
    projectId,
    scriptId,
    expectedCommand,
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
  answer: { isApproved: boolean; note: string; choice?: string }
): Promise<void> {
  const after = await changeRun(id, (run) =>
    answerApproval(run, stepId, answer, Date.now())
  )
  if (after?.script && after.status === "stopped") stopRunAgents(after)
  await drive(id)
}

/** Goes on with a paused run, trying its failed step again. */
export async function resumeWorkflowRun(id: string): Promise<void> {
  await changeRun(id, resumeRun)
  await drive(id)
}

/** Ends a run for good, and stops the agent that works on it. */
export async function cancelWorkflowRun(id: string): Promise<void> {
  const before = getRun(id)
  const after = await changeRun(id, (run) => cancelRun(run, Date.now()))
  if (!before || !after || isEnded(before)) return
  stopRunAgents(after)
  await release(after)
}

function stopRunAgents(run: WorkflowRun): void {
  for (const {
    state: { chatId },
  } of unfinishedSteps(run)) {
    const working = chatId ? getChat(chatId) : undefined
    if (!chatId || !working) continue
    // Or what waits would start it again. Its reply can be over while the
    // tasks it handed out aren't.
    useChatStore.setState(({ chats }) => {
      const chat = chats[chatId]
      return chat
        ? { chats: { ...chats, [chatId]: { ...chat, queue: [] } } }
        : {}
    })
    stopWatches(chatId)
    // Interrupting a reply leaves the subagents that went on after another.
    if (runningSubagents(working).length) endSession(chatId, true)
    stopWork(chatId)
    changeLimit(chatId, { resumes: false })
  }
}

/** Pauses every run, along with their agents, which Stop Everything ends. */
export function pauseWorkflows(): void {
  for (const run of useWorkflowStore.getState().runs) {
    if (run.status !== "running") continue
    void attempt(`pause:${run.id}`, `Couldn’t pause “${run.title}”`, () =>
      changeRun(run.id, pauseRun).then((paused) => {
        // Or it would go on by itself once its plan limit resets.
        if (!paused) return
        for (const {
          state: { chatId },
        } of unfinishedSteps(paused)) {
          if (chatId) changeLimit(chatId, { resumes: false })
        }
      })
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
  switch (trigger.type) {
    case "schedule":
      return { ...trigger, nextRunAt: nextRun(trigger.schedule, Date.now()) }
    case "pullRequest":
      return { type: "pullRequest", since: Date.now() }
    case "webhook":
      // Nothing passes while it's paused: requests are turned away then.
      return trigger
  }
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
