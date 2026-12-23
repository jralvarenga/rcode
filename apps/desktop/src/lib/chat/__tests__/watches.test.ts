import { describe, expect, test } from "bun:test"

import { evaluate, toMessage } from "@/lib/chat/watches/evaluate"
import { describeProgress, formatCountdown } from "@/lib/chat/watches/progress"
import {
  deadline,
  describeSubject,
  describeWatch,
  findWatchBlocks,
  readSpec,
} from "@/lib/chat/watches/spec"
import { approveWatch, createWatch, retryDelay } from "@/lib/chat/watches/state"
import type { WatchCheck, WatchSnapshot, WatchSpec } from "@/models/watch"

function spec(json: object): WatchSpec {
  const read = readSpec(JSON.stringify(json))
  if (!("spec" in read)) throw new Error(read.error)
  return read.spec
}

const check = (name: string, status: WatchCheck["status"]): WatchCheck => ({
  name,
  status,
  url: status === "failed" ? `https://github.com/run/${name}` : null,
})

function pr(
  checks: WatchCheck[],
  more: Partial<Extract<WatchSnapshot, { kind: "pullRequest" }>> = {}
): WatchSnapshot {
  return {
    kind: "pullRequest",
    host: "github",
    number: 17,
    title: "Add watches",
    url: "https://github.com/me/app/pull/17",
    state: "open",
    head: "abc",
    checks,
    reviews: [],
    comments: [],
    reviewDecision: null,
    mergeable: null,
    ...more,
  }
}

describe("watch blocks", () => {
  test("recognizes longer closing fences and ignores nested fence examples", () => {
    const json = '{"kind":"timer","after":5}'
    const sample = ["~~~~rcode-watch", json, "~~~~~"].join("\n")
    expect(findWatchBlocks(sample)).toEqual([json])
    expect(findWatchBlocks(["````md", sample, "````"].join("\n"))).toEqual([])
  })

  test("finds each block an agent wrote, and nothing else", () => {
    const text = [
      "Pushed. I'll wait for CI.",
      "```rcode-watch",
      '{"kind":"pullRequest","pr":17}',
      "```",
      "```json",
      '{"kind":"timer","after":1}',
      "```",
      "~~~ rcode-watch",
      '{"kind":"timer","after":5}',
      "~~~",
    ].join("\n")
    expect(findWatchBlocks(text)).toEqual([
      '{"kind":"pullRequest","pr":17}',
      '{"kind":"timer","after":5}',
    ])
  })

  test("says why a block can't be watched", () => {
    expect(readSpec("{kind:")).toEqual({
      source: "{kind:",
      error: "It isn't valid JSON.",
    })
    const read = readSpec('{"kind":"file","path":"build.log"}')
    expect("error" in read && read.error).toStartWith("path:")
    expect("error" in readSpec('{"kind":"checks","ref":"--help"}')).toBe(true)
    expect("error" in readSpec('{"kind":"url","url":"file:///etc"}')).toBe(true)
    expect("error" in readSpec('{"kind":"pullRequest","pr":"17 --web"}')).toBe(
      true
    )
  })

  test("fills in what the agent left out", () => {
    const command = spec({ kind: "command", command: "gh run list" })
    expect(command).toMatchObject({ until: "success", every: 30 })
    expect(describeWatch(command)).toBe("Waiting for a command to pass")
    expect(describeWatch(spec({ kind: "pullRequest", pr: 17 }))).toBe(
      "Watching pull request #17"
    )
    expect(
      describeWatch(spec({ kind: "timer", after: 20, label: "Deploy" }))
    ).toBe("Deploy")
    expect(
      deadline(spec({ kind: "url", url: "http://x", timeout: 5 }), 0)
    ).toBe(300_000)
  })
})

test("detects a new log match even when the rolling window loses an older match", () => {
  const watch = spec({ kind: "file", path: "/tmp/build.log", text: "ready" })
  const before = {
    kind: "file",
    exists: true,
    size: 100,
    modified: 1,
    matches: 1,
    line: "ready",
    lastMatchEnd: 19,
  } as const
  const after = { ...before, size: 120, modified: 2, lastMatchEnd: 112 }
  expect(evaluate(watch, before, after)?.isFinal).toBe(true)
  expect(evaluate(watch, after, after)).toBeUndefined()
})

describe("pull request watches", () => {
  const watch = spec({ kind: "pullRequest", pr: 17 })

  test("speaks once the checks finish, and lists them", () => {
    const running = pr([check("build", "running"), check("lint", "passed")])
    expect(evaluate(watch, undefined, running)).toBeUndefined()
    const done = pr([check("build", "failed"), check("lint", "passed")])
    const finding = evaluate(watch, running, done)
    expect(finding?.title).toBe("1 of 2 checks failed")
    expect(finding?.isFinal).toBe(false)
    expect(finding?.details).toContain(
      "- build: failed (https://github.com/run/build)"
    )
    // It already said so.
    expect(evaluate(watch, done, done)).toBeUndefined()
  })

  test("speaks again when a new push finishes its checks", () => {
    const done = pr([check("build", "failed")])
    const pushed = pr([check("build", "passed")], { head: "def" })
    expect(evaluate(watch, done, pushed)?.title).toBe("All 1 check passed")
  })

  test("tells about new reviews and comments, but not old ones", () => {
    const note = { at: "2026-12-22T10:00:00Z", body: "Looks off" }
    const before = pr([], {
      reviews: [{ author: "old", state: "commented", ...note }],
    })
    const after = pr([], {
      reviews: [
        { author: "old", state: "commented", ...note },
        { author: "rigo", state: "changes_requested", ...note },
      ],
      comments: [{ author: "cubic", state: "commented", ...note }],
    })
    const finding = evaluate(watch, before, after)
    expect(finding?.title).toBe("rigo requested changes")
    expect(finding?.details).toContain("cubic commented")
    expect(finding?.isFinal).toBe(false)
    if (finding) expect(toMessage(watch, finding)).toContain("keeps going")
    expect(evaluate(watch, undefined, after)).toBeUndefined()
  })

  test("reports a review dismissal even when its body is unchanged", () => {
    const review = { id: "R1", author: "rigo", at: "t1", body: "Looks good" }
    const before = pr([], { reviews: [{ ...review, state: "approved" }] })
    const after = pr([], { reviews: [{ ...review, state: "dismissed" }] })
    expect(evaluate(watch, before, after)?.title).toBe(
      "rigo dismissed a review"
    )
  })

  test("tells about edited and inline comments, by their ids", () => {
    const summary = {
      id: "C1",
      author: "coderabbitai",
      state: "commented",
      at: "t1",
      updated: "t1",
      body: "No issues found",
    }
    const before = pr([], { comments: [summary] })
    const edited = pr([], {
      comments: [
        { ...summary, updated: "t2", body: "2 issues found" },
        {
          id: "T1",
          author: "copilot",
          state: "commented",
          at: "t2",
          updated: "t2",
          body: "Off by one",
          path: "src/a.rs",
          line: 12,
        },
      ],
    })
    const finding = evaluate(watch, before, edited)
    expect(finding?.title).toBe("copilot commented")
    expect(finding?.details).toContain("copilot on src/a.rs:12: “Off by one”")
    expect(finding?.details).toContain("coderabbitai edited a comment")
    expect(finding?.details).toContain("coderabbitai: “2 issues found”")
    if (finding) {
      expect(toMessage(watch, finding, "https://x/pull/17")).toContain(
        "Read all of it at https://x/pull/17."
      )
    }
    // An edit that only touched the time, such as a reaction, says nothing.
    const touched = pr([], { comments: [{ ...summary, updated: "t3" }] })
    expect(evaluate(watch, before, touched)).toBeUndefined()
    const review = { ...summary, id: "R1", author: "cubic-dev-ai" }
    const rewritten = pr([], {
      reviews: [{ ...review, updated: "t5", body: "1 issue found" }],
    })
    expect(
      evaluate(watch, pr([], { reviews: [review] }), rewritten)?.title
    ).toBe("cubic-dev-ai edited a review")
  })

  test("reads every host's links, and names GitLab's merge requests", () => {
    for (const link of [
      "https://gitlab.com/g/app/-/merge_requests/3",
      "https://bitbucket.org/t/app/pull-requests/9",
      "https://cursor.com/codebase/me/app/pull/4",
      "#17",
    ]) {
      expect(
        readSpec(JSON.stringify({ kind: "pullRequest", pr: link }))
      ).toHaveProperty("spec")
    }
    expect(
      describeSubject(
        spec({
          kind: "pullRequest",
          pr: "https://gitlab.com/g/app/-/merge_requests/3",
        })
      )
    ).toBe("Merge request !3")
    expect(
      describeSubject(spec({ kind: "pullRequest", pr: 9, host: "bitbucket" }))
    ).toBe("Pull request #9")
    expect(
      readSpec(JSON.stringify({ kind: "pullRequest", pr: 1, host: "svn" }))
    ).toHaveProperty("error")
  })

  test("ends when it's merged", () => {
    const finding = evaluate(watch, pr([]), pr([], { state: "merged" }))
    expect(finding).toMatchObject({ title: "It was merged", isFinal: true })
  })
})

describe("other watches", () => {
  test("a command waits until it passes, fails or changes", () => {
    const passes = spec({ kind: "command", command: "x" })
    const run = (exitCode: number | null, output = ""): WatchSnapshot => ({
      kind: "command",
      exitCode,
      output,
    })
    expect(evaluate(passes, undefined, run(1))).toBeUndefined()
    expect(evaluate(passes, run(1), run(0))?.title).toBe("The command passed")
    const changes = spec({ kind: "command", command: "x", until: "change" })
    expect(evaluate(changes, undefined, run(0, "a"))).toBeUndefined()
    expect(evaluate(changes, run(0, "a"), run(0, "a"))).toBeUndefined()
    expect(evaluate(changes, run(0, "a"), run(0, "b"))?.title).toBe(
      "Its output changed"
    )
  })

  test("a file waits for new lines with its text", () => {
    const ready = spec({ kind: "file", path: "/tmp/dev.log", text: "ready" })
    const file = (size: number, matches: number): WatchSnapshot => ({
      kind: "file",
      exists: true,
      size,
      modified: size,
      matches,
      line: "ready on :3000",
    })
    // What was there when it started doesn't count.
    expect(evaluate(ready, undefined, file(10, 1))).toBeUndefined()
    expect(evaluate(ready, file(10, 1), file(20, 1))).toBeUndefined()
    expect(evaluate(ready, file(10, 1), file(20, 2))?.title).toBe(
      "“ready” appeared"
    )
    // A file written again from the start counts from zero.
    expect(evaluate(ready, file(50, 3), file(5, 1))).toBeDefined()
  })

  test("a process and an address end the wait", () => {
    const process = spec({ kind: "process", pid: 42 })
    expect(
      evaluate(process, undefined, { kind: "process", running: true })
    ).toBe(undefined)
    expect(
      evaluate(process, undefined, { kind: "process", running: false })?.isFinal
    ).toBe(true)
    const site = spec({ kind: "url", url: "http://localhost:3000" })
    const answer = (status: number | null): WatchSnapshot => ({
      kind: "url",
      status,
      error: status ? null : "Nothing answered.",
    })
    expect(evaluate(site, undefined, answer(null))).toBeUndefined()
    expect(evaluate(site, undefined, answer(502))).toBeUndefined()
    expect(evaluate(site, undefined, answer(200))?.title).toBe(
      "It answered 200"
    )
  })
})

describe("watch state", () => {
  test("a command waits for the person, then counts from then", () => {
    const command = spec({ kind: "command", command: "x" })
    const waiting = createWatch("t", "{}", command, 0, "It runs every 30s.")
    expect(waiting.status).toBe("approval")
    expect(describeProgress(waiting, 0)).toBe("Waiting for you to allow it")
    const allowed = approveWatch(waiting, 60_000)
    expect(allowed).toMatchObject({ status: "watching", createdAt: 60_000 })
    expect(allowed.until).toBe(60_000 + 120 * 60_000)
  })

  test("waits longer after each failure, up to five minutes", () => {
    expect(retryDelay(30_000, 1)).toBe(60_000)
    expect(retryDelay(30_000, 9)).toBe(300_000)
    expect(formatCountdown(65_000)).toBe("1:05")
    expect(formatCountdown(3_725_000)).toBe("1:02:05")
  })
})
