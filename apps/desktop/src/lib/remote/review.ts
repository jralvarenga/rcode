import type { z } from "zod"
import { callDesktop } from "@/lib/desktop"
import { iso } from "@/lib/remote/names"
import {
  type ReviewInput,
  type ReviewSource,
  reviewCommitsSchema,
  reviewContentsSchema,
  type reviewFileInputSchema,
  reviewSourcesSchema,
} from "@/models/remote-git"

type Row = Record<string, unknown>

function toSource(
  source: ReviewSource,
  { metadataOnly }: Pick<ReviewInput, "metadataOnly">
): Row {
  const { kind, commit, subject, base, head, mergeBase } = source
  return {
    id: commit ?? kind,
    kind,
    title:
      kind === "commit"
        ? `Commit ${(commit ?? "").slice(0, 7)}`
        : kind === "working-tree"
          ? "Uncommitted"
          : `Changes vs ${base ?? "HEAD"}`,
    ...(subject?.trim() && { commitSubject: subject.trim() }),
    baseRef: base,
    headRef: head,
    ...(mergeBase && { mergeBase }),
    diff: source.diff,
    diffHash: source.hash,
    truncated: source.isCut,
    ...(metadataOnly && { patchesDeferred: true }),
    files: source.files.map(
      ({ path, previousPath, change, additions, deletions }) => ({
        path,
        previousPath,
        changeType: change,
        additions,
        deletions,
      })
    ),
  }
}

/** What changed in a checkout: uncommitted, on its branch, or in a commit. */
export async function previewDiffs(
  folder: string,
  { cwd, ...input }: ReviewInput
): Promise<Row> {
  const files = input.file ? [input.file] : []
  const kinds = input.commitSha
    ? ["commit"]
    : [input.sourceKind ?? files[0]?.sourceKind].filter(
        (kind) => kind !== undefined && kind !== "commit"
      )
  const sources = await callDesktop(
    "review_diffs",
    {
      folder,
      request: {
        kinds: kinds.length ? kinds : ["working-tree", "branch-range"],
        base: input.baseRef ?? null,
        mergeBase: input.mergeBase ?? null,
        commit: input.commitSha ?? null,
        ignoresWhitespace: input.ignoreWhitespace ?? false,
        listsOnly: input.metadataOnly ?? false,
        paths: files.flatMap(({ path, previousPath }) =>
          previousPath && previousPath !== path ? [previousPath, path] : [path]
        ),
      },
    },
    reviewSourcesSchema
  )
  return {
    cwd,
    generatedAt: iso(Date.now()),
    sources: sources.map((source) => toSource(source, input)),
  }
}

export async function listCommits(
  folder: string,
  base: string | undefined
): Promise<Row> {
  const { commits, isCut } = await callDesktop(
    "review_commits",
    { folder, base: base ?? null },
    reviewCommitsSchema
  )
  return { commits, truncated: isCut }
}

/** Both sides of a file, for the lines a diff leaves out. */
export async function readContents(
  folder: string,
  input: Omit<z.infer<typeof reviewFileInputSchema>, "cwd">
): Promise<Row> {
  const { sourceKind, changeType, baseRef, headRef, oldPath, newPath } = input
  const { before, after } = await callDesktop(
    "review_file",
    {
      folder,
      request: {
        kind: sourceKind,
        change: changeType,
        base: baseRef,
        head: headRef,
        oldPath,
        newPath,
      },
    },
    reviewContentsSchema
  )
  return { oldContents: before, newContents: after }
}
