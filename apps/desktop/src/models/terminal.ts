import { z } from "zod"

const serverSchema = z.object({
  pid: z.number(),
  port: z.number(),
  host: z.string(),
  /** The tool it's known by, like "Vite". */
  name: z.string(),
  /** Whether it's worth opening in a browser. */
  isWeb: z.boolean(),
  /**
   * What to end to stop only this one, when it isn't the command in front: an
   * agent started it, or it was left in the background.
   */
  job: z.number().nullable(),
})

/**
 * `attach` joins its tmux or screen session, `resume` ends the agent there and
 * goes on with its conversation here, `rerun` starts the command again here.
 */
const takeoverSchema = z.enum(["attach", "resume", "rerun"])

const listedTerminalSchema = z.object({
  id: z.string(),
  /** Opened in rcode, a server one of its agents started, or outside it. */
  kind: z.enum(["own", "agent", "outside"]),
  pid: z.number(),
  /** The chat or page it belongs to, only for rcode's own. */
  scope: z.string().nullable(),
  /** The app it's open in, or the agent that started it. */
  app: z.string().nullable(),
  /** Where that app is, when it can come to the front. */
  appPath: z.string().nullable(),
  tty: z.string().nullable(),
  shell: z.string().nullable(),
  folder: z.string().nullable(),
  /** What runs in front, shortened, or `null` at the prompt. */
  command: z.string().nullable(),
  commandLine: z.string().nullable(),
  startedAt: z.number(),
  servers: z.array(serverSchema),
  processes: z.array(
    z.object({ pid: z.number(), command: z.string(), depth: z.number() })
  ),
  /** The process of the command, to stop what was seen and nothing newer. */
  running: z.number().nullable(),
  /** The conversation an agent has open in it. */
  conversation: z
    .object({ title: z.string().nullable(), isWorking: z.boolean() })
    .nullable(),
  /** How what runs outside can go on in rcode. */
  openAs: takeoverSchema.nullable(),
  /** Whether rcode itself was started from it, and ends with it. */
  hostsApp: z.boolean(),
})

export const listedTerminalsSchema = z.array(listedTerminalSchema)

/** What to run in rcode to go on with a terminal outside it. */
export const takeoverPlanSchema = z.object({
  kind: takeoverSchema,
  command: z.string(),
  folder: z.string().nullable(),
})

export type Takeover = z.infer<typeof takeoverSchema>
export type TakeoverPlan = z.infer<typeof takeoverPlanSchema>
export type TerminalServer = z.infer<typeof serverSchema>
export type ListedTerminal = z.infer<typeof listedTerminalSchema>
