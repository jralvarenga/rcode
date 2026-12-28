import { expect, test } from "bun:test"

import { groupRuns, readRunNotice, runNotices } from "@/lib/workflows/describe"
import {
  answerApproval,
  beginStep,
  cancelRun,
  completeStep,
  createRun,
  currentStep,
  failStep,
  holdsOpen,
  needsPerson,
  pauseRun,
  pickNext,
  resumeRun,
  retryStep,
  startRun,
} from "@/lib/workflows/engine"
import type { Workflow, WorkflowRun, WorkflowStep } from "@/models/workflow"

const MINUTE = 60_000

const script = (id: string, retries = 0): WorkflowStep => ({
  id,
  title: id,
  kind: "script",
  projectId: "p",
  scriptId: "s",
  retries,
})
const approval: WorkflowStep = { id: "ok", title: "Go on?", kind: "approval" }

function workflow(
  steps: WorkflowStep[],
  workspace: Workflow["workspace"] = "checkout"
): Workflow {
  return {
    id: "w",
    title: "Release",
    steps,
    triggers: [],
    workspace,
    isEnabled: true,
    createdAt: 0,
  }
}

function run(
  steps: WorkflowStep[],
  change: Partial<WorkflowRun> = {},
  workspace?: Workflow["workspace"]
): WorkflowRun {
  const id = change.id ?? "r"
  return {
    ...startRun(
      createRun(workflow(steps, workspace), {
        id,
        key: id,
        origin: "person",
        now: 0,
      })
    ),
    ...change,
  }
}

const at = (run: WorkflowRun) => currentStep(run)?.step.id

test("goes through its steps in order and ends after the last one", () => {
  let now = run([script("build"), script("test")])
  now = beginStep(now, "build", 1)
  now = completeStep(now, "build", "built", 2)
  expect(now.status).toBe("running")
  expect(at(now)).toBe("test")
  now = completeStep(beginStep(now, "test", 3), "test", "passed", 4)
  expect(now).toMatchObject({ status: "completed", endedAt: 4 })
  expect(now.states.map(({ output }) => output)).toEqual(["built", "passed"])
})

test("a late result of a step that is done changes nothing", () => {
  const done = completeStep(
    beginStep(run([script("a"), script("b")]), "a", 1),
    "a",
    "first",
    2
  )
  expect(completeStep(done, "a", "second", 3)).toBe(done)
  expect(failStep(done, "a", { error: "late", canRetry: true, now: 3 })).toBe(
    done
  )
  expect(beginStep(done, "a", 3)).toBe(done)
})

test("a step that began doesn't begin again", () => {
  const begun = beginStep(run([script("a")]), "a", 1)
  expect(beginStep(begun, "a", 2)).toBe(begun)
})

test("a failure without retries pauses the run for the person", () => {
  const failed = failStep(beginStep(run([script("a")]), "a", 1), "a", {
    error: "broke",
    output: "log",
    canRetry: true,
    now: 2,
  })
  expect(failed.status).toBe("paused")
  expect(needsPerson(failed)).toBe(true)
  expect(failed.states[0]).toMatchObject({ error: "broke", output: "log" })
  const resumed = resumeRun(failed)
  expect(resumed.status).toBe("running")
  expect(resumed.states[0]).toMatchObject({ status: "pending", attempts: 1 })
  expect(resumed.states[0]?.error).toBeUndefined()
})

test("retries rest longer each time and then pause", () => {
  let now = run([script("a", 2)])
  const rests: (number | undefined)[] = []
  for (let attempt = 0; attempt < 3; attempt++) {
    now = failStep(beginStep(now, "a", 0), "a", {
      error: "broke",
      canRetry: true,
      now: 0,
    })
    rests.push(now.states[0]?.wakeAt)
    if (now.status === "running") now = retryStep(now, "a")
  }
  expect(rests).toEqual([5 * MINUTE, 20 * MINUTE, undefined])
  expect(now.status).toBe("paused")
})

test("what a person stopped isn't tried again", () => {
  const stopped = failStep(beginStep(run([script("a", 3)]), "a", 0), "a", {
    error: "stopped",
    canRetry: false,
    now: 0,
  })
  expect(stopped.status).toBe("paused")
  expect(stopped.states[0]?.wakeAt).toBeUndefined()
})

test("an approval waits, and its note reaches later steps", () => {
  const waiting = beginStep(run([approval, script("a")]), "ok", 1)
  expect(needsPerson(waiting)).toBe(true)
  const said = { isApproved: true, note: " Only the docs " }
  const approved = answerApproval(waiting, "ok", said, 2)
  expect(approved.states[0]?.output).toBe("Approved: Only the docs")
  expect(at(approved)).toBe("a")
  // Twice, like a double click.
  expect(answerApproval(approved, "ok", said, 3)).toBe(approved)
})

test("a run holds rcode open between steps and until it's approved", () => {
  const wait: WorkflowStep = { id: "w", title: "w", kind: "wait", minutes: 10 }
  const asking = beginStep(run([approval, wait, script("a", 1)]), "ok", 1)
  expect(holdsOpen(asking)).toBe(true)
  const said = { isApproved: true, note: "" }
  const between = answerApproval(asking, "ok", said, 2)
  expect(holdsOpen(between)).toBe(true)
  // Its time is saved, so it goes on when rcode opens again.
  const resting = beginStep(between, "w", 3)
  expect(holdsOpen(resting)).toBe(false)
  // What works counts by itself.
  const working = beginStep(completeStep(resting, "w", "", 4), "a", 5)
  expect(holdsOpen(working)).toBe(false)
  const error = { error: "broke", now: 6 }
  expect(holdsOpen(failStep(working, "a", { ...error, canRetry: true }))).toBe(
    false
  )
  expect(holdsOpen(failStep(working, "a", { ...error, canRetry: false }))).toBe(
    false
  )
  expect(holdsOpen(run([script("a")], { status: "queued" }))).toBe(false)
})

test("a rejection ends the run before the next step", () => {
  const waiting = beginStep(run([approval, script("a")]), "ok", 1)
  const rejected = answerApproval(
    waiting,
    "ok",
    { isApproved: false, note: "" },
    2
  )
  expect(rejected).toMatchObject({ status: "stopped", endedAt: 2 })
  expect(rejected.states[1]?.status).toBe("pending")
  expect(resumeRun(rejected)).toBe(rejected)
})

test("an approval can't be given before it's asked, nor to a cancelled run", () => {
  const said = { isApproved: true, note: "" }
  const early = run([approval])
  expect(answerApproval(early, "ok", said, 1)).toBe(early)
  const cancelled = cancelRun(beginStep(early, "ok", 1), 2)
  expect(answerApproval(cancelled, "ok", said, 3)).toBe(cancelled)
})

test("a wait says when it's over", () => {
  const wait: WorkflowStep = { id: "w", title: "w", kind: "wait", minutes: 10 }
  expect(beginStep(run([wait]), "w", 1000).states[0]).toMatchObject({
    status: "waiting",
    wakeAt: 1000 + 10 * MINUTE,
  })
})

test("pausing leaves an approval as it is", () => {
  const waiting = beginStep(run([approval]), "ok", 1)
  expect(pauseRun(waiting)).toBe(waiting)
  expect(pauseRun(run([script("a")])).status).toBe("paused")
})

test("runs in the same folder wait for each other, worktrees don't", () => {
  const queued = (id: string, startedAt: number) => ({
    id,
    startedAt,
    status: "queued" as const,
  })
  const same = [
    run([approval], { id: "a" }),
    run([approval], queued("c", 3)),
    run([approval], queued("b", 2)),
  ]
  expect(pickNext(same, "w")).toBeUndefined()
  const ended = same.with(0, cancelRun(same[0] as WorkflowRun, 1))
  expect(pickNext(ended, "w")?.id).toBe("b")
  const apart = ["a", "b"].map((id) => run([approval], { id }, "worktree"))
  const next = run([approval], queued("c", 3), "worktree")
  expect(pickNext([...apart, next], "w")?.id).toBe("c")
  const third = run([approval], { id: "d" }, "worktree")
  expect(pickNext([...apart, third, next], "w")).toBeUndefined()
})

test("tells a person who closed the window what needs them", () => {
  const waiting = beginStep(run([approval], { id: "a" }), "ok", 1)
  const working = beginStep(run([script("s")], { id: "b" }), "s", 1)
  const ended = cancelRun(run([approval], { id: "c" }), 1)
  const [notice, ...others] = runNotices([waiting, working, ended])
  expect(others).toEqual([])
  expect(notice?.body).toBe("Needs your approval: Go on?")
  expect(readRunNotice(notice?.chatId ?? "")).toBe("a")
  expect(readRunNotice("some-chat")).toBeUndefined()
  const groups = groupRuns([waiting, working, ended])
  expect(groups.waiting).toEqual([waiting])
  expect(groups.active).toEqual([working])
  expect(groups.ended).toEqual([ended])
})
