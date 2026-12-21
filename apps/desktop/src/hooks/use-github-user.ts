import { useEffect, useState } from "react"

import { fetchGithubUser, type GithubUser } from "@/lib/github"

type GithubUserState = {
  user: GithubUser | null
  isLoading: boolean
}

/**
 * Loads the GitHub user signed in to the `gh` CLI once on mount.
 * `user` stays `null` when nobody is signed in or `gh` isn't available.
 */
export function useGithubUser(): GithubUserState {
  const [state, setState] = useState<GithubUserState>({
    user: null,
    isLoading: true,
  })

  useEffect(() => {
    let cancelled = false

    fetchGithubUser().then((user) => {
      if (!cancelled) {
        setState({ user, isLoading: false })
      }
    })

    return () => {
      cancelled = true
    }
  }, [])

  return state
}
