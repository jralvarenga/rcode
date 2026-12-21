import { invoke, isTauri } from "@tauri-apps/api/core"
import { openUrl } from "@tauri-apps/plugin-opener"
import { z } from "zod"

export const githubUserSchema = z.object({
  login: z.string(),
  name: z.string().nullable(),
  avatarUrl: z.string().nullable(),
})

export type GithubUser = z.infer<typeof githubUserSchema>

/**
 * Asks the Rust side for the GitHub user the `gh` CLI is signed in to.
 * Resolves to `null` outside Tauri, when `gh` is missing or logged out, or
 * when the response doesn't match the schema.
 */
export async function fetchGithubUser(): Promise<GithubUser | null> {
  if (!isTauri()) {
    return null
  }

  const result = await invoke<unknown>("github_user").catch(() => null)
  const parsed = githubUserSchema.nullable().safeParse(result)

  return parsed.success ? parsed.data : null
}

/**
 * Opens a GitHub profile in the default browser, through the opener plugin
 * in Tauri and a new tab in a plain browser.
 */
export async function openGithubProfile(login: string): Promise<void> {
  const url = `https://github.com/${encodeURIComponent(login)}`

  if (isTauri()) {
    await openUrl(url)
    return
  }

  window.open(url, "_blank", "noopener,noreferrer")
}
