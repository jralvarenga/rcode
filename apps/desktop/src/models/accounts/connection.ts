import { z } from "zod"

export const hostIdSchema = z.enum([
  "github",
  "origin",
  "gitlab",
  "bitbucket",
  "forgejo",
  "bitbucketDataCenter",
  "azure",
])

/** What Settings → Accounts connects through a CLI: the hosts and 1Password. */
export const accountIdSchema = z.enum([...hostIdSchema.options, "onepassword"])

export const hostAccountSchema = z.object({
  /** What the CLI calls this account. */
  key: z.string(),
  login: z.string().nullable(),
  name: z.string().nullable(),
  avatarUrl: z.string().nullable(),
  hostname: z.string(),
  /** The account the CLI uses. */
  active: z.boolean(),
  error: z.string().nullable(),
  /** The bkt context of a Bitbucket Data Center server. */
  context: z.string().optional(),
})

export const hostStatusSchema = z.object({
  id: accountIdSchema,
  installed: z.boolean(),
  path: z.string().nullable(),
  version: z.string().nullable(),
  auth: z.enum(["signedIn", "signedOut", "unknown"]),
  accounts: z.array(hostAccountSchema),
  installCommand: z.string(),
  signInCommand: z.string(),
  message: z.string().nullable(),
})

export const accountTaskSchema = z.object({
  id: accountIdSchema,
  kind: z.enum(["signIn", "install"]),
  status: z.enum(["running", "succeeded", "failed", "cancelled"]),
  command: z.string(),
  output: z.array(z.string()),
  url: z.string().nullable(),
  code: z.string().nullable(),
  message: z.string().nullable(),
})

export type HostId = z.infer<typeof hostIdSchema>
export type AccountId = z.infer<typeof accountIdSchema>
export type HostAccount = z.infer<typeof hostAccountSchema>
export type HostStatus = z.infer<typeof hostStatusSchema>
export type AccountTask = z.infer<typeof accountTaskSchema>
export type AccountTaskKind = AccountTask["kind"]
