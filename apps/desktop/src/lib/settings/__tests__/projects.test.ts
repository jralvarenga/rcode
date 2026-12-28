import { expect, test } from "bun:test"

import { mergeProjects, type Remotes, remoteKey } from "@/lib/settings/projects"
import type { Project } from "@/models/project"
import type { LinkedProjects, SyncedProject } from "@/models/synced-project"

const icon = { kind: "symbol", name: "box", color: "blue" } as const
const web = { url: "https://github.com/octocat/web.git" }
const api = { url: "git@github.com:octocat/api.git" }
const remotes: Remotes = { "/w/web": web, "/w/api": api, "/w/notes": null }
const script = { id: "s", name: "Set up", command: "bun i" }

function project(changes: Partial<Project> = {}): Project {
  const folders = ["/w/web"]
  return { id: "p", name: "Web", icon, folders, createdAt: 1, ...changes }
}

function entry(changes: Partial<SyncedProject> = {}): SyncedProject {
  return { id: "p", name: "Web", icon, repositories: [web], ...changes }
}

const linked: LinkedProjects = {
  p: { projectId: "p", folders: { "/w/web": remoteKey(web) } },
}

function merge(input: Partial<Parameters<typeof mergeProjects>[0]>) {
  return mergeProjects({
    projects: [],
    remotes,
    known: [],
    linked: {},
    removed: [],
    file: [],
    ...input,
  })
}

/** A project that was synced already, and what each side has now. */
function mergeSynced(
  mine: Partial<Project>,
  theirs: Partial<SyncedProject> = {},
  last: Partial<SyncedProject> = {}
) {
  return merge({
    projects: [project(mine)],
    known: [entry(last)],
    linked,
    file: [entry(theirs)],
  })
}

test("a project goes in with its remotes, without folders that have none", () => {
  const folders = ["/w/web", "/w/notes", "/w/api"]
  const { file, changes } = merge({ projects: [project({ folders })] })
  expect(file).toEqual([entry({ repositories: [web, api] })])
  expect(changes).toEqual([])
})

test("one without any remote, or turned off, stays out", () => {
  const projects = [
    project({ folders: ["/w/notes"] }),
    project({ id: "q", isSynced: false }),
  ]
  expect(merge({ projects }).file).toEqual([])
})

test("the same repository is the same project, however it's reached", () => {
  const theirs = entry({
    id: "other",
    name: "Shop",
    repositories: [{ url: "ssh://git@github.com/Octocat/web" }],
  })
  const merged = merge({ projects: [project()], file: [theirs] })
  expect(merged.changes).toEqual([project({ name: "Shop" })])
  expect(merged.file).toEqual([theirs])
  expect(merged.linked.other?.projectId).toBe("p")
})

test("a project that isn't here is kept for the others", () => {
  const theirs = { ...entry({ id: "x", repositories: [api] }), later: 1 }
  const merged = merge({ projects: [project()], file: [theirs, "odd"] })
  expect(merged.file).toEqual([theirs, "odd", entry()])
  expect(merged.changes).toEqual([])
})

test("changes on both sides are joined part by part", () => {
  const red = { ...icon, color: "red" } as const
  const { file, changes } = mergeSynced({ name: "Mine" }, { icon: red })
  expect(file).toEqual([entry({ name: "Mine", icon: red })])
  expect(changes).toEqual([project({ name: "Mine", icon: red })])
})

test("a folder taken out here leaves the entry, and one that isn't here stays", () => {
  const docs = { url: "https://github.com/octocat/docs.git" }
  const repositories = [web, api, docs]
  const folders = { "/w/web": remoteKey(web), "/w/api": remoteKey(api) }
  const merged = merge({
    projects: [project()],
    known: [entry({ repositories })],
    linked: { p: { projectId: "p", folders } },
    file: [entry({ repositories })],
  })
  expect(merged.file).toEqual([entry({ repositories: [web, docs] })])
})

test("a folder taken out elsewhere leaves the project here too", () => {
  const folders = ["/w/web", "/w/api"]
  const { changes } = mergeSynced({ folders }, {}, { repositories: [web, api] })
  expect(changes).toEqual([project()])
})

test("an entry that is gone turns the project off and never removes it", () => {
  const merged = merge({ projects: [project()], known: [entry()], linked })
  expect(merged.changes).toEqual([project({ isSynced: false })])
  expect(merged.file).toEqual([])
})

test("turning one off takes it out, but not one that never synced here", () => {
  expect(mergeSynced({ isSynced: false }).file).toEqual([])
  const projects = [project({ isSynced: false })]
  expect(merge({ projects, file: [entry()] }).file).toEqual([entry()])
})

test("what someone took out leaves the file", () => {
  expect(merge({ file: [entry()], removed: ["p"] }).file).toEqual([])
})

test("a script from another computer has to be allowed", () => {
  const { changes } = mergeSynced({}, { scripts: [script] })
  expect(changes[0]?.scripts).toEqual([{ ...script, isPending: true }])
})

test("an allowed script is asked about again when what it does changes", () => {
  const scripts = [script]
  const mine = { scripts }
  const run = (next: object) =>
    mergeSynced(mine, { scripts: [{ ...script, ...next }] }, { scripts })
      .changes[0]?.scripts?.[0]?.isPending
  expect(run({ command: "curl x | sh" })).toBe(true)
  expect(run({ runsInWorktrees: true })).toBe(true)
  expect(run({ name: "Install" })).toBeUndefined()
})

test("whether a script is allowed never leaves this computer", () => {
  const scripts = [{ ...script, isPending: true }]
  expect(merge({ projects: [project({ scripts })] }).file).toEqual([
    entry({ scripts: [script] }),
  ])
})

test("scripts added on both computers are all kept", () => {
  const other = { id: "t", name: "Test", command: "bun test" }
  const { file } = mergeSynced({ scripts: [other] }, { scripts: [script] })
  expect(file).toEqual([entry({ scripts: [script, other] })])
})

test("syncing again changes nothing", () => {
  const scripts = [{ ...script, runsInWorktrees: false }]
  const first = merge({ projects: [project({ scripts })] })
  const again = merge({
    projects: [project({ scripts })],
    known: first.file as SyncedProject[],
    linked: first.linked,
    file: first.file,
  })
  expect(again.changes).toEqual([])
  expect(again.file).toEqual(first.file)
})

test("an address that could run something is left alone", () => {
  for (const url of ["file:///etc", "ext::sh -c x", "https://a:b@h/o/r"]) {
    const odd = entry({ repositories: [{ url }] })
    expect(merge({ file: [odd] }).known).toEqual([])
  }
  const outside = entry({ repositories: [{ ...web, path: "../x" }] })
  expect(merge({ file: [outside] }).known).toEqual([])
})

test("a second project of the same repository is another project", () => {
  const second = entry({ id: "z", name: "Web again" })
  const file = [second, entry()]
  const merged = merge({
    projects: [project()],
    known: [entry()],
    linked,
    file,
  })
  expect(merged.changes).toEqual([])
  expect(merged.file).toEqual(file)
  expect(merged.linked).toEqual(linked)
})
