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

test("a script keeps which one of rcode.json it came from", () => {
  const scripts = [{ ...script, fromFile: "Set up" }]
  const { file, changes } = mergeSynced({}, { scripts })
  expect(file).toEqual([entry({ scripts })])
  expect(changes[0]?.scripts).toEqual([
    { ...script, fromFile: "Set up", isPending: true },
  ])
  const edited = [{ ...script, fromFile: "Set up", command: "bun ci" }]
  const update = mergeSynced({ scripts }, { scripts: edited }, { scripts })
  expect(update.changes[0]?.scripts?.[0]).toMatchObject(edited[0] ?? {})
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

test("projects that only share a repository are different ones", () => {
  const shared = { url: "https://github.com/octocat/shared.git" }
  const shop = entry({ id: "x", repositories: [api, shared] })
  const blog = project({ folders: ["/w/web", "/w/shared"] })
  const merged = merge({
    projects: [blog],
    remotes: { ...remotes, "/w/shared": shared },
    file: [shop],
  })
  expect(merged.changes).toEqual([])
  expect(merged.file).toEqual([shop, entry({ repositories: [web, shared] })])
})

test("the same repositories come before some of them", () => {
  const small = entry({ id: "x", name: "Small" })
  const big = entry({ id: "y", name: "Big", repositories: [web, api] })
  const folders = ["/w/web", "/w/api"]
  const merged = merge({ projects: [project({ folders })], file: [small, big] })
  expect(merged.changes).toEqual([project({ folders, name: "Big" })])
  expect(merged.linked.x).toBeUndefined()
})

test("the same id comes before the same repositories", () => {
  const file = [entry({ id: "z", name: "Other" }), entry()]
  const merged = merge({ projects: [project()], file })
  expect(merged.changes).toEqual([])
  expect(Object.keys(merged.linked)).toEqual(["p"])
})

test("a link that never reached the repository holds no project back", () => {
  const theirs = entry({ id: "a" })
  const merged = merge({ projects: [project()], linked, file: [theirs] })
  expect(merged.file).toEqual([theirs])
  expect(merged.linked.a?.projectId).toBe("p")
})

test("an entry that can't be read is waited for, not taken as gone", () => {
  const newer = { ...entry(), icon: { kind: "hologram" } }
  const merged = merge({
    projects: [project()],
    known: [entry()],
    linked,
    file: [newer],
  })
  expect(merged.changes).toEqual([])
  expect(merged.file).toEqual([newer])
  expect(merged.linked).toEqual(linked)
  expect(merged.waiting).toEqual([entry()])
  // Nor added a second time by a computer that never knew it.
  expect(merge({ projects: [project()], file: [newer] }).file).toEqual([newer])
  expect(merge({ file: [newer], removed: ["p"] }).file).toEqual([])
})

test("a short address written by hand is a repository", () => {
  const short = entry({ repositories: [{ url: "octocat/web" }] })
  const merged = merge({ projects: [project()], file: [short] })
  expect(merged.linked.p?.projectId).toBe("p")
  expect(merged.file).toHaveLength(1)
})

test("a script that takes another id is still found by its old one", () => {
  const own = { ...script, id: "mine" }
  const [shared] =
    merge({
      projects: [project({ scripts: [own] })],
      file: [entry({ scripts: [script] })],
    }).changes[0]?.scripts ?? []
  expect(shared).toEqual({ ...script, formerIds: ["mine"] })
})

test("a project taken out elsewhere doesn't become another one", () => {
  const other = entry({ id: "o", name: "Other", repositories: [web, api] })
  const merged = merge({
    projects: [project()],
    known: [entry(), other],
    linked,
    file: [other],
  })
  expect(merged.changes).toEqual([project({ isSynced: false })])
  expect(merged.file).toEqual([other])
})

test("a copied entry with the same id is left alone", () => {
  const copy = entry({ name: "Copy", repositories: [api] })
  const second = project({ id: "q", name: "Api", folders: ["/w/api"] })
  const merged = merge({
    projects: [project(), second],
    known: [entry()],
    linked,
    file: [entry(), copy],
  })
  expect(merged.changes).toEqual([])
  expect(merged.file.slice(0, 2)).toEqual([entry(), copy])
  expect(merged.linked.p?.projectId).toBe("p")
})

test("a project added again takes what its entry has", () => {
  const theirs = entry({ repositories: [web, api], scripts: [script] })
  const again = project({ id: "again", name: "web" })
  const merged = merge({
    projects: [again],
    known: [theirs],
    linked,
    file: [theirs],
  })
  expect(merged.file).toEqual([theirs])
  expect(merged.changes[0]).toMatchObject({ id: "again", name: "Web" })
})

test("the last folder stays when its repository was taken out elsewhere", () => {
  const theirs = entry({ repositories: [api] })
  const first = mergeSynced({}, theirs)
  expect(first.file).toEqual([theirs])
  const next = merge({
    projects: [project()],
    known: [theirs],
    linked: first.linked,
    file: first.file,
  })
  expect(next.file).toEqual([theirs])
  expect(next.changes).toEqual([])
})

test("a project's settings sync with its entry, without access", () => {
  const settings = { followUps: "queue", access: "full" } as const
  const { file, changes } = mergeSynced({ settings }, {}, {})
  expect(file).toEqual([entry({ settings: { followUps: "queue" } })])
  expect(changes).toEqual([])
  // An older rcode's entry, without them, keeps them here.
  const older = mergeSynced({ settings }, { settings: undefined })
  expect(older.changes).toEqual([])
})

test("settings from another computer come here, and access stays as it was", () => {
  const { changes } = mergeSynced(
    { settings: { access: "ask" } },
    { settings: { newChatsIn: "worktree", access: "full" } },
    { settings: {} }
  )
  expect(changes[0]?.settings).toEqual({
    newChatsIn: "worktree",
    access: "ask",
  })
})
