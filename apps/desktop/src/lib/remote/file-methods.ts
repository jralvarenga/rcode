import { callDesktop } from "@/lib/desktop"
import { errorMessage } from "@/lib/errors"
import { requireCheckout } from "@/lib/remote/folders"
import { readInput } from "@/lib/remote/git-errors"
import type { PartialHandlers } from "@/lib/remote/git-methods"
import { RpcFailure, refuseFor } from "@/lib/remote/rpc"
import {
  type Contents,
  contentsSchema,
  type Entries,
  entriesSchema,
  listEntriesInputSchema,
  readFileInputSchema,
  searchEntriesInputSchema,
  writeFileInputSchema,
  writtenSchema,
} from "@/models/remote-files"

type Powers = {
  /** Whether the device may change files, which it may when it may operate. */
  canWrite: boolean
  /**
   * Whether it may read and write what git ignores, where secrets are. Only a
   * device that may use terminals, which can read them anyway, gets them.
   */
  canReadIgnored: boolean
}

type Failure =
  | "workspace_path_outside_root"
  | "path_not_file"
  | "binary_file"
  | "changed_on_disk"
  | "operation_failed"

/** The files of the checkouts rcode lists, for T3 Code's file browser. */
export function createFileHandlers({
  canWrite,
  canReadIgnored,
}: Powers): PartialHandlers {
  return {
    open: () => undefined,
    call: (method, payload) => {
      switch (method) {
        case "projects.listEntries":
          return listEntries(payload)
        case "projects.searchEntries":
          return searchEntries(payload)
        case "projects.readFile":
          return readFile(payload, canReadIgnored)
        case "projects.writeFile":
          if (!canWrite) {
            throw refuseFor("filesystem:write", "This device can only read.")
          }
          return writeFile(payload, canReadIgnored)
        default:
          return undefined
      }
    },
  }
}

function toEntries({ entries, isCut }: Entries) {
  return {
    entries: entries.map(({ path, kind, isIgnored }) => ({
      path,
      kind,
      ...(isIgnored && { ignored: true }),
    })),
    truncated: isCut,
  }
}

async function listEntries(payload: unknown) {
  const { cwd, directoryPath } = readInput(listEntriesInputSchema, payload)
  try {
    const folder = await requireCheckout(cwd)
    const entries = await callDesktop(
      "workspace_entries",
      { folder, directory: directoryPath ?? null },
      entriesSchema
    )
    return toEntries(entries)
  } catch (error) {
    throw entriesFailure("ProjectListEntriesError", { cwd }, error)
  }
}

async function searchEntries(payload: unknown) {
  const input = readInput(searchEntriesInputSchema, payload)
  const { cwd, query, limit, kind, imageOnly } = input
  try {
    const folder = await requireCheckout(cwd)
    const entries = await callDesktop(
      "search_workspace",
      {
        folder,
        request: {
          query,
          limit,
          kind: kind ?? null,
          imagesOnly: imageOnly ?? false,
        },
      },
      entriesSchema
    )
    return toEntries(entries)
  } catch (error) {
    throw entriesFailure(
      "ProjectSearchEntriesError",
      { cwd, queryLength: query.length, limit },
      error
    )
  }
}

async function readFile(payload: unknown, canReadIgnored: boolean) {
  const input = readInput(readFileInputSchema, payload)
  const { cwd, relativePath } = input
  const isBase64 = input.encoding === "base64"
  let contents: Contents
  try {
    const folder = await requireCheckout(cwd)
    contents = await callDesktop(
      "read_workspace_file",
      {
        folder,
        request: {
          path: relativePath,
          isBase64,
          allowsMissing: input.allowMissing ?? false,
          readsIgnored: canReadIgnored,
        },
      },
      contentsSchema
    )
  } catch (error) {
    throw fileFailure("ProjectReadFileError", input, error)
  }
  switch (contents.kind) {
    case "text":
      return {
        relativePath: contents.path,
        contents: contents.text,
        byteLength: contents.size,
        truncated: contents.isCut,
      }
    case "bytes":
      return {
        relativePath: contents.path,
        contents: contents.base64,
        byteLength: contents.size,
        truncated: contents.isCut,
      }
    case "missing":
      return {
        relativePath: contents.path,
        contents: "",
        byteLength: 0,
        truncated: false,
        exists: false,
      }
    case "binary":
      throw fileFailure(
        "ProjectReadFileError",
        input,
        "This file isn’t text.",
        "binary_file"
      )
  }
}

async function writeFile(payload: unknown, canWriteIgnored: boolean) {
  const input = readInput(writeFileInputSchema, payload)
  let written: { kind: "saved" | "changed"; path: string }
  try {
    const folder = await requireCheckout(input.cwd)
    written = await callDesktop(
      "write_workspace_file",
      {
        folder,
        request: {
          path: input.relativePath,
          contents: input.contents,
          isBase64: input.encoding === "base64",
          ifRevisions: input.ifRevisions ?? null,
          writesIgnored: canWriteIgnored,
        },
      },
      writtenSchema
    )
  } catch (error) {
    throw fileFailure("ProjectWriteFileError", input, error)
  }
  if (written.kind === "changed") {
    throw fileFailure(
      "ProjectWriteFileError",
      input,
      "This file changed since it was read. Open it again.",
      "changed_on_disk"
    )
  }
  return { relativePath: written.path }
}

/** Apps need a message that isn't empty, and a refusal stays one. */
function messageOf(error: unknown): string {
  return errorMessage(error).trim() || "rcode couldn’t do it."
}

function entriesFailure(
  tag: "ProjectListEntriesError" | "ProjectSearchEntriesError",
  context: Record<string, unknown>,
  error: unknown
): RpcFailure {
  if (error instanceof RpcFailure) return error
  return new RpcFailure({
    _tag: tag,
    ...context,
    failure:
      tag === "ProjectListEntriesError"
        ? "directory_list_failed"
        : "search_index_search_failed",
    message: messageOf(error),
  })
}

function fileFailure(
  tag: "ProjectReadFileError" | "ProjectWriteFileError",
  { cwd, relativePath }: { cwd: string; relativePath: string },
  error: unknown,
  failure: Failure = "operation_failed"
): RpcFailure {
  if (error instanceof RpcFailure) return error
  return new RpcFailure({
    _tag: tag,
    cwd,
    relativePath,
    failure,
    message: messageOf(error),
  })
}
