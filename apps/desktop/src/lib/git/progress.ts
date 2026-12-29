import { create } from "zustand"

/** What a git action is doing now, by checkout: "Pushing…". */
export const useGitProgress = create<Record<string, string | undefined>>()(
  () => ({})
)

/** Says what a checkout's git action is doing, or that it's over. */
export function showGitProgress(
  checkout: string,
  label: string | undefined
): void {
  useGitProgress.setState({ [checkout]: label })
}
