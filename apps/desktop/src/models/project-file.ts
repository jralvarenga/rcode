import { z } from "zod"

import { projectColors } from "@/models/project"
import { branchPrefixSchema, newChatsInSchema } from "@/models/project-settings"

export const PROJECT_FILE_NAME = "rcode.json"

/** Where editors find the schema, the copy in rcode's repository. */
export const PROJECT_FILE_SCHEMA_URL =
  "https://raw.githubusercontent.com/jralvarenga/rcode/main/schemas/rcode.schema.json"

export const MAX_FILE_SCRIPTS = 50

/** A path inside the folder, written with `/`, like `assets/logo.svg`. */
const insidePathSchema = z
  .string()
  .trim()
  .min(1)
  .max(512)
  .refine(
    (path) =>
      !/^[/\\~]|^[a-z]:|\\/i.test(path) &&
      path.split("/").every((part) => part !== "" && part !== ".."),
    { message: "It has to be a path inside the folder, like assets/logo.svg." }
  )
  .describe("A path inside the project's folder, like assets/logo.svg.")

export const fileScriptSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(1)
      .max(100)
      .describe("What the script is called in rcode."),
    command: z
      .string()
      .trim()
      .min(1)
      .max(4096)
      .describe(
        "The shell command. rcode never runs it until someone imports it and reads it."
      ),
    runsInWorktrees: z
      .boolean()
      .optional()
      .describe(
        "Whether it runs by itself in every new worktree, like installing packages."
      ),
  })
  .describe("A script people can import into their project.")

export type FileScript = z.infer<typeof fileScriptSchema>

const fileIconSchema = z.union([
  insidePathSchema.describe(
    "An image in the folder (SVG, PNG or ICO, up to 512 KB), used when the project is added."
  ),
  z
    .object({
      symbol: z
        .string()
        .min(1)
        .max(80)
        .describe("An icon id from rcode's list."),
      color: z.enum(projectColors).optional(),
    })
    .describe("One of rcode's icons, used when the project is added."),
])

/**
 * `rcode.json` at the root of a project's first folder (FR-PR-6). It comes
 * from a repository, so nothing in it raises access, adds MCP servers, names
 * a path outside the folder or runs before someone imports it.
 */
export const projectFileSchema = z
  .object({
    $schema: z.string().optional().describe("Where editors find this schema."),
    icon: fileIconSchema.optional(),
    newChatsIn: newChatsInSchema
      .optional()
      .describe(
        "Where new chats work: the project's checkout, or a new worktree. Settings on a computer go first."
      ),
    branchPrefix: branchPrefixSchema
      .optional()
      .describe(
        "What the branches rcode names start with, like feat/. Settings on a computer go first."
      ),
    scripts: z
      .array(fileScriptSchema)
      .max(MAX_FILE_SCRIPTS)
      .optional()
      .describe("Scripts to offer, which each person imports."),
  })
  .describe(
    "Project settings for rcode, shared through the repository. Keys rcode doesn't know are ignored."
  )

export type ProjectFile = z.infer<typeof projectFileSchema>

/** What Rust read at the root of a folder. */
export const readProjectFileSchema = z.object({
  /** `null` when there is none. */
  text: z.string().nullable(),
  /** In milliseconds since 1970. */
  modifiedAt: z.number().nullable(),
})
