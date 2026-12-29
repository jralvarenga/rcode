import { describe, expect, test } from "bun:test"

import {
  describeChecks,
  findLinearIssues,
  formatDuration,
  listReviewers,
  summarizeChecks,
  threadsByFile,
} from "@/lib/pull-requests/readiness"
import type {
  PullRequestCheck,
  PullRequestDetail,
  ReviewThread,
} from "@/models/pull-request"

const check = (status: PullRequestCheck["status"]): PullRequestCheck => ({
  name: status,
  workflow: null,
  status,
  url: null,
  startedAt: null,
  completedAt: null,
  isRequired: false,
})

describe("describeChecks", () => {
  test("puts failures first, then what still runs", () => {
    expect(describeChecks([check("passed"), check("failed")])).toEqual({
      tone: "blocked",
      label: "1 of 2 checks failed",
    })
    expect(describeChecks([check("passed"), check("queued")]).tone).toBe(
      "waiting"
    )
    expect(describeChecks([check("passed")]).label).toBe("Check passed")
    expect(describeChecks([check("passed"), check("skipped")]).label).toBe(
      "1 passed, 1 skipped"
    )
    expect(describeChecks([check("skipped")]).label).toBe("1 check skipped")
    expect(describeChecks([]).tone).toBe("none")
  })
})

test("formatDuration", () => {
  expect(formatDuration("2026-01-01T00:00:00Z", "2026-01-01T00:00:42Z")).toBe(
    "42s"
  )
  expect(formatDuration("2026-01-01T00:00:00Z", "2026-01-01T00:03:05Z")).toBe(
    "3m 05s"
  )
  expect(formatDuration(null, "2026-01-01T00:00:42Z")).toBe("")
  expect(formatDuration("2026-01-01T00:01:00Z", "2026-01-01T00:00:00Z")).toBe(
    ""
  )
})

test("threadsByFile leaves out outdated threads and ones without a line", () => {
  const thread = (id: string, extra: Partial<ReviewThread>): ReviewThread => ({
    id,
    path: "a.ts",
    line: 3,
    side: "additions",
    resolved: false,
    outdated: false,
    canReply: true,
    canResolve: true,
    comments: [{ id: "c", person: null, body: "Hi", at: "" }],
    ...extra,
  })
  const found = threadsByFile([
    thread("1", {}),
    thread("2", { outdated: true }),
    thread("3", { line: null }),
    thread("4", { path: "b.ts" }),
  ])
  expect(found.get("a.ts")?.map(({ id }) => id)).toEqual(["1"])
  expect(found.get("b.ts")?.map(({ id }) => id)).toEqual(["4"])
})

describe("the status rows", () => {
  const person = (login: string) => ({ login, avatarUrl: null })
  const thread = (login: string, resolved: boolean) => ({
    resolved,
    comments: [{ id: login, person: person(login), body: "", at: "" }],
  })
  const detail = (fields: object) =>
    ({
      author: person("me"),
      body: "",
      reviewers: [],
      timeline: [],
      threads: [],
      checks: [],
      ...fields,
    }) as unknown as PullRequestDetail

  test("summarizeChecks takes the worst status and counts the good ones", () => {
    expect(
      summarizeChecks([check("passed"), check("skipped"), check("running")])
    ).toMatchObject({ status: "running", done: 2 })
    expect(summarizeChecks([check("running"), check("failed")])).toMatchObject({
      status: "failed",
      done: 0,
    })
  })

  test("listReviewers adds bots that only commented, with their check", () => {
    const reviewers = listReviewers(
      detail({
        reviewers: [
          {
            person: person("ana"),
            state: "approved",
            members: [],
            moreMembers: 0,
          },
        ],
        threads: [
          thread("cubic-dev-ai", false),
          thread("cubic-dev-ai", true),
          thread("bo", true),
          thread("me", false),
        ],
        checks: [{ ...check("passed"), name: "cubic · AI code reviewer" }],
      })
    )
    expect(
      reviewers.map(({ person, state, unresolved }) => [
        person.login,
        state,
        unresolved,
      ])
    ).toEqual([
      ["ana", "approved", 0],
      ["cubic-dev-ai", "passed", 1],
      ["bo", "commented", 0],
    ])
  })

  test("listReviewers shows a team's people, with the reviews they did", () => {
    const [team] = listReviewers(
      detail({
        reviewers: [
          {
            person: person("core"),
            state: "requested",
            members: [person("ana"), person("bo")],
            moreMembers: 2,
          },
          {
            person: person("bo"),
            state: "approved",
            members: [],
            moreMembers: 0,
          },
        ],
      })
    )
    expect(
      team?.members.map(({ person, state }) => [person.login, state])
    ).toEqual([
      ["ana", null],
      ["bo", "approved"],
    ])
    expect(team?.moreMembers).toBe(2)
  })

  test("findLinearIssues lists each linked issue once", () => {
    const url = "https://linear.app/acme/issue/ENG-12"
    expect(
      findLinearIssues(
        detail({ body: `Fixes ${url}/a-title`, timeline: [{ body: url }] })
      )
    ).toEqual([{ key: "ENG-12", url }])
  })
})
