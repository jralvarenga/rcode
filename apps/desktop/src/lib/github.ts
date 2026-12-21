import { invoke, isTauri } from "@tauri-apps/api/core"
import { openUrl } from "@tauri-apps/plugin-opener"
import { z } from "zod"

export const githubAccountSchema = z.object({
  login: z.string(),
  active: z.boolean(),
  name: z.string().nullable(),
  avatarUrl: z.string().nullable(),
})

export const githubStateSchema = z.object({
  ghInstalled: z.boolean(),
  activeUser: githubAccountSchema.nullable(),
  accounts: z.array(githubAccountSchema),
})

export type GithubAccount = z.infer<typeof githubAccountSchema>
export type GithubState = z.infer<typeof githubStateSchema>

export const GH_INSTALL_URL = "https://cli.github.com"

const UNAVAILABLE: GithubState = {
  ghInstalled: false,
  activeUser: null,
  accounts: [],
}

/**
 * Asks the Rust side for the github.com accounts of the `gh` CLI. Resolves to
 * an unavailable state outside Tauri, when the command fails, or when the
 * response doesn't match the schema.
 */
export async function fetchGithubState(): Promise<GithubState> {
  if (!isTauri()) {
    return UNAVAILABLE
  }

  const result = await invoke<unknown>("github_state").catch(() => null)
  const parsed = githubStateSchema.safeParse(result)

  return parsed.success ? parsed.data : UNAVAILABLE
}

/**
 * Makes `login` the active `gh` account through `gh auth switch` and returns
 * the refreshed state. Rejects with a readable message when it fails.
 */
export async function switchGithubAccount(login: string): Promise<GithubState> {
  if (!isTauri()) {
    throw new Error("Switching accounts only works in the desktop app.")
  }

  const result = await invoke<unknown>("switch_github_account", {
    login,
  }).catch((error: unknown) => {
    throw toError(error, `Couldn't switch to @${login}.`)
  })
  const parsed = githubStateSchema.safeParse(result)
  if (!parsed.success) {
    throw new Error("gh returned an unexpected response.")
  }

  return parsed.data
}

/**
 * Opens `gh auth login --web` in the user's terminal. rcode never sees the
 * token: `gh` stores it itself (FR-AG-3).
 */
export async function signInWithGh(): Promise<void> {
  if (!isTauri()) {
    throw new Error("Signing in with gh only works in the desktop app.")
  }

  await invoke("github_sign_in").catch((error: unknown) => {
    throw toError(error, "Couldn't open Terminal for gh auth login.")
  })
}

/**
 * Opens a GitHub profile in the default browser.
 */
export function openGithubProfile(login: string): Promise<void> {
  return openExternal(`https://github.com/${encodeURIComponent(login)}`)
}

/**
 * Opens a URL in the default browser, through the opener plugin in Tauri and
 * a new tab in a plain browser.
 */
export async function openExternal(url: string): Promise<void> {
  if (isTauri()) {
    await openUrl(url)
    return
  }

  window.open(url, "_blank", "noopener,noreferrer")
}

function toError(error: unknown, fallback: string): Error {
  if (typeof error === "string" && error.trim()) {
    return new Error(error)
  }

  return error instanceof Error ? error : new Error(fallback)
}
