import { focusManager } from "@tanstack/react-query"
import { isTauri } from "@tauri-apps/api/core"
import { z } from "zod"
import { create } from "zustand"

import { callDesktop } from "@/lib/desktop"
import { showWarning } from "@/lib/errors"
import { useProjectStore } from "@/lib/projects/store"
import type { ProjectIcon } from "@/models/project"
import {
  fileScriptSchema,
  MAX_FILE_SCRIPTS,
  PROJECT_FILE_NAME,
  type ProjectFile,
  projectFileSchema,
  readProjectFileSchema,
} from "@/models/project-file"

const EVERY_MS = 15_000

/** What a folder's `rcode.json` says, once read. */
export type ProjectFileState =
  | { status: "missing" }
  | {
      status: "read"
      /** What could be used. A broken key is left out. */
      file: ProjectFile
      /** What was wrong with it, to say once. */
      problems: string[]
      modifiedAt: number | null
    }
  | { status: "failed"; error: string }

type ProjectFiles = {
  /** By the folder it's at the root of. */
  files: Record<string, ProjectFileState>
}

export const useProjectFiles = create<ProjectFiles>()(() => ({ files: {} }))

interface Parsed {
  file: ProjectFile
  problems: string[]
}

/**
 * Reads `rcode.json` without ever failing: what can't be used is left out and
 * said in `problems`. Keys rcode doesn't know are ignored.
 */
export function parseProjectFile(text: string): Parsed {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    return { file: {}, problems: ["It isn’t valid JSON."] }
  }
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return { file: {}, problems: ["It has to be one JSON object."] }
  }
  const record = raw as Record<string, unknown>
  const file: Record<string, unknown> = {}
  const problems: string[] = []
  const { scripts: _, ...shape } = projectFileSchema.shape
  for (const [key, schema] of Object.entries(shape)) {
    if (record[key] === undefined) continue
    const parsed = (schema as z.ZodType).safeParse(record[key])
    if (parsed.success) file[key] = parsed.data
    else problems.push(`“${key}” was left out: ${firstIssue(parsed.error)}`)
  }
  if (record.scripts !== undefined) {
    const scripts = readScripts(record.scripts, problems)
    if (scripts) file.scripts = scripts
  }
  return { file: file as ProjectFile, problems }
}

function readScripts(raw: unknown, problems: string[]): ProjectFile["scripts"] {
  if (!Array.isArray(raw)) {
    problems.push("“scripts” was left out: it has to be a list.")
    return undefined
  }
  if (raw.length > MAX_FILE_SCRIPTS) {
    problems.push(`Only the first ${MAX_FILE_SCRIPTS} scripts are offered.`)
  }
  const names = new Set<string>()
  return raw.slice(0, MAX_FILE_SCRIPTS).flatMap((item, index) => {
    const parsed = fileScriptSchema.safeParse(item)
    if (!parsed.success) {
      problems.push(
        `Script ${index + 1} was left out: ${firstIssue(parsed.error)}`
      )
      return []
    }
    // A script is known by its name, so the second one of a name can't be.
    if (names.has(parsed.data.name)) {
      problems.push(`A second script named “${parsed.data.name}” was left out.`)
      return []
    }
    names.add(parsed.data.name)
    return [parsed.data]
  })
}

function firstIssue(error: z.ZodError): string {
  const [issue] = error.issues
  const where = issue?.path.length ? `${issue.path.join(".")}: ` : ""
  const message = (issue?.message ?? "it isn’t valid").replace(/\.$/, "")
  return `${where}${message}.`
}

/** Reads one folder's `rcode.json` again, and keeps what it says. */
export async function refreshProjectFile(folder: string): Promise<void> {
  if (!isTauri()) return
  const read = await callDesktop(
    "read_project_file",
    { folder },
    readProjectFileSchema
  ).catch((error: unknown): ProjectFileState => {
    return { status: "failed", error: String(error) }
  })
  const before = useProjectFiles.getState().files[folder]
  const next: ProjectFileState =
    "status" in read
      ? read
      : read.text === null
        ? { status: "missing" }
        : (unchanged(before, read.modifiedAt) ?? {
            status: "read",
            ...parseProjectFile(read.text),
            modifiedAt: read.modifiedAt,
          })
  if (next === before) return
  useProjectFiles.setState(({ files }) => ({
    files: { ...files, [folder]: next },
  }))
  if (next.status === "read" && next.problems.length) {
    warnOnce(folder, next.modifiedAt, next.problems)
  }
}

function unchanged(
  before: ProjectFileState | undefined,
  modifiedAt: number | null
): ProjectFileState | undefined {
  return before?.status === "read" &&
    modifiedAt !== null &&
    before.modifiedAt === modifiedAt
    ? before
    : undefined
}

const WARNED_KEY = "rcode-project-file-warned"
const MAX_WARNED = 50

/** The versions of files whose problems were told, kept across launches. */
function readWarned(): string[] {
  try {
    const kept: unknown = JSON.parse(localStorage.getItem(WARNED_KEY) ?? "[]")
    return Array.isArray(kept)
      ? kept.filter((key) => typeof key === "string")
      : []
  } catch {
    return []
  }
}

function keepWarned(keys: readonly string[]): void {
  try {
    localStorage.setItem(WARNED_KEY, JSON.stringify(keys.slice(-MAX_WARNED)))
  } catch {
    // Without storage it's told again next launch, which is fine.
  }
}

/** Says once, for each version of the file, what in it couldn't be used. */
function warnOnce(
  folder: string,
  modifiedAt: number | null,
  problems: readonly string[]
): void {
  const key = `${folder}:${modifiedAt}`
  const warned = readWarned()
  if (warned.includes(key)) return
  keepWarned([...warned, key])
  const project = useProjectStore
    .getState()
    .projects.find(({ folders }) => folders[0] === folder)
  showWarning(
    `Part of ${PROJECT_FILE_NAME} was left out`,
    `${project ? `${project.name}: ` : ""}${problems[0]}${problems.length > 1 ? ` (and ${problems.length - 1} more)` : ""}`,
    {
      id: `project-file:${folder}`,
      action: { label: "OK", onAction: () => undefined },
    }
  )
}

/** The folders whose `rcode.json` counts: each project's first. */
function projectRoots(): string[] {
  return useProjectStore
    .getState()
    .projects.flatMap(({ folders }) => (folders[0] ? [folders[0]] : []))
}

/**
 * Keeps every project's `rcode.json` read: now, when a project is added or
 * its folders change, on focus, and every 15 seconds. Returns how to stop.
 */
export function startProjectFiles(): () => void {
  const run = () => {
    for (const folder of projectRoots()) void refreshProjectFile(folder)
  }
  run()
  const timer = setInterval(run, EVERY_MS)
  const stopFocus = focusManager.subscribe((isFocused) => {
    if (isFocused) run()
  })
  const stopProjects = useProjectStore.subscribe((state, before) => {
    if (state.projects === before.projects) return
    const known = useProjectFiles.getState().files
    for (const folder of projectRoots()) {
      if (!known[folder]) void refreshProjectFile(folder)
    }
  })
  return () => {
    clearInterval(timer)
    stopFocus()
    stopProjects()
  }
}

/**
 * The symbol a folder's `rcode.json` chose for its project, or `null`. An
 * image it names comes with the icons the folder has (`project_icons`).
 */
export async function readFileIcon(
  folder: string
): Promise<ProjectIcon | null> {
  const read = await callDesktop(
    "read_project_file",
    { folder },
    readProjectFileSchema
  ).catch(() => null)
  if (!read?.text) return null
  const { icon } = parseProjectFile(read.text).file
  if (typeof icon !== "object") return null
  return { kind: "symbol", name: icon.symbol, color: icon.color ?? "gray" }
}

/** Writes a first `rcode.json`. Rust refuses when there is one already. */
export async function writeProjectFile(
  folder: string,
  text: string
): Promise<void> {
  await callDesktop("create_project_file", { folder, text }, z.null())
  await refreshProjectFile(folder)
}
