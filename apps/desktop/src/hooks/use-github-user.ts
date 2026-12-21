import { isTauri } from "@tauri-apps/api/core"
import { useCallback, useEffect, useRef, useState } from "react"

import {
  fetchGithubState,
  type GithubState,
  signInWithGh,
  switchGithubAccount,
} from "@/lib/github"

type GithubUser = {
  /** `null` until the first load finishes. */
  state: GithubState | null
  isRefreshing: boolean
  /** The login being switched to, while `gh auth switch` runs. */
  switchingTo: string | null
  error: string | null
  refresh: () => Promise<void>
  switchAccount: (login: string) => Promise<void>
  signIn: () => Promise<void>
}

/**
 * Loads the github.com accounts of the `gh` CLI, reloads them whenever the
 * window regains focus (so finishing `gh auth login` in Terminal shows up on
 * return), and switches or adds accounts through `gh`.
 */
export function useGithubUser(): GithubUser {
  const [state, setState] = useState<GithubState | null>(null)
  const [isRefreshing, setIsRefreshing] = useState(true)
  const [switchingTo, setSwitchingTo] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const latestRequest = useRef(0)

  const refresh = useCallback(async () => {
    const request = ++latestRequest.current
    setIsRefreshing(true)
    const next = await fetchGithubState()
    if (request === latestRequest.current) {
      setState(next)
      setIsRefreshing(false)
    }
  }, [])

  const switchAccount = useCallback(async (login: string) => {
    const request = ++latestRequest.current
    setSwitchingTo(login)
    setError(null)
    try {
      const next = await switchGithubAccount(login)
      if (request === latestRequest.current) {
        setState(next)
      }
    } catch (cause) {
      setError(messageOf(cause))
    } finally {
      setSwitchingTo(null)
      if (request === latestRequest.current) {
        setIsRefreshing(false)
      }
    }
  }, [])

  const signIn = useCallback(async () => {
    setError(null)
    try {
      await signInWithGh()
    } catch (cause) {
      setError(messageOf(cause))
    }
  }, [])

  useEffect(() => {
    void refresh()

    if (!isTauri()) {
      return undefined
    }

    const handleFocus = () => {
      void refresh()
    }
    window.addEventListener("focus", handleFocus)

    return () => {
      window.removeEventListener("focus", handleFocus)
    }
  }, [refresh])

  return {
    state,
    isRefreshing,
    switchingTo,
    error,
    refresh,
    switchAccount,
    signIn,
  }
}

function messageOf(cause: unknown): string {
  return cause instanceof Error ? cause.message : "Something went wrong."
}
