import {
  focusManager,
  MutationCache,
  QueryCache,
  QueryClient,
} from "@tanstack/react-query"

import { errorMessage, showError } from "@/lib/errors"

type ErrorMeta = {
  /** What failed: "Couldn’t switch the branch". */
  errorTitle?: string
}

type QueryMeta = ErrorMeta & {
  /** Reports a failed refresh too, when what was read before still shows. */
  reportsRefresh?: boolean
}

declare module "@tanstack/react-query" {
  interface Register {
    queryMeta: QueryMeta
    mutationMeta: ErrorMeta
  }
}

// A Tauri window stays "visible" while another app is in front, so refetching
// on focus needs the window's own focus event as well.
focusManager.setEventListener((handleFocus) => {
  const listener = () => handleFocus()
  window.addEventListener("focus", listener)
  window.addEventListener("visibilitychange", listener)
  return () => {
    window.removeEventListener("focus", listener)
    window.removeEventListener("visibilitychange", listener)
  }
})

/** What each failing query last said, so polling doesn't repeat it. */
const reported = new Map<string, string>()

/**
 * Reads only report a failure when they have an `errorTitle` and something on
 * screen waits for them, so background reads stay quiet.
 */
const queryCache = new QueryCache({
  onError: (error, query) => {
    const { errorTitle, reportsRefresh } = query.meta ?? {}
    if (!errorTitle || !query.getObserversCount()) return
    if (query.state.data !== undefined && !reportsRefresh) return
    const message = errorMessage(error)
    if (reported.get(query.queryHash) === message) return
    reported.set(query.queryHash, message)
    showError(error, errorTitle)
  },
  onSuccess: (_data, query) => void reported.delete(query.queryHash),
})
queryCache.subscribe(({ type, query }) => {
  // Coming back to it later is worth saying it again.
  if (type === "observerRemoved" && !query.getObserversCount()) {
    reported.delete(query.queryHash)
  }
})

/** The app-wide cache. Everything it reads comes from local commands. */
export const queryClient = new QueryClient({
  queryCache,
  // A mutation is something the person did, so it always says why it failed.
  mutationCache: new MutationCache({
    onError: (error, _variables, _result, mutation) =>
      showError(error, mutation.meta?.errorTitle),
  }),
  defaultOptions: {
    queries: { networkMode: "always", retry: false },
    mutations: { networkMode: "always" },
  },
})
