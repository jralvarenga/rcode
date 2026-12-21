import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useReducer,
} from "react"

type HistoryState = {
  entries: string[]
  index: number
}

type HistoryAction =
  { type: "push"; entry: string } | { type: "back" } | { type: "forward" }

export interface NavigationHistoryContextValue {
  current: string
  canGoBack: boolean
  canGoForward: boolean
  push: (entry: string) => void
  back: () => void
  forward: () => void
}

interface Props {
  initialEntry?: string
  children: ReactNode
}

const NavigationHistoryContext =
  createContext<NavigationHistoryContextValue | null>(null)

function historyReducer(
  state: HistoryState,
  action: HistoryAction
): HistoryState {
  switch (action.type) {
    case "push": {
      if (state.entries[state.index] === action.entry) {
        return state
      }
      const entries = [...state.entries.slice(0, state.index + 1), action.entry]
      return { entries, index: entries.length - 1 }
    }
    case "back":
      return { ...state, index: Math.max(0, state.index - 1) }
    case "forward":
      return {
        ...state,
        index: Math.min(state.entries.length - 1, state.index + 1),
      }
  }
}

/**
 * Keeps the in-app back and forward history, and binds ⌘[ and ⌘] to it.
 */
export function NavigationHistoryProvider({
  initialEntry = "/",
  children,
}: Props) {
  const [state, dispatch] = useReducer(historyReducer, {
    entries: [initialEntry],
    index: 0,
  })

  const push = useCallback((entry: string) => {
    dispatch({ type: "push", entry })
  }, [])
  const back = useCallback(() => {
    dispatch({ type: "back" })
  }, [])
  const forward = useCallback(() => {
    dispatch({ type: "forward" })
  }, [])

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (
        event.defaultPrevented ||
        !(event.metaKey || event.ctrlKey) ||
        event.altKey ||
        (event.key !== "[" && event.key !== "]")
      ) {
        return
      }
      const focused = document.activeElement
      if (
        focused?.matches("input, textarea") ||
        (focused instanceof HTMLElement && focused.isContentEditable) ||
        document.querySelector(
          '[role="dialog"]:not([hidden], [data-closed], [aria-hidden="true"])'
        )
      ) {
        return
      }
      if (event.key === "[") {
        event.preventDefault()
        back()
      } else if (event.key === "]") {
        event.preventDefault()
        forward()
      }
    }

    window.addEventListener("keydown", handleKeyDown)
    return () => window.removeEventListener("keydown", handleKeyDown)
  }, [back, forward])

  const value = useMemo<NavigationHistoryContextValue>(
    () => ({
      current: state.entries[state.index] ?? initialEntry,
      canGoBack: state.index > 0,
      canGoForward: state.index < state.entries.length - 1,
      push,
      back,
      forward,
    }),
    [state, initialEntry, push, back, forward]
  )

  return (
    <NavigationHistoryContext.Provider value={value}>
      {children}
    </NavigationHistoryContext.Provider>
  )
}

/**
 * Reads the navigation history. Must be used inside NavigationHistoryProvider.
 */
export function useNavigationHistory(): NavigationHistoryContextValue {
  const context = useContext(NavigationHistoryContext)
  if (!context) {
    throw new Error(
      "useNavigationHistory must be used within a NavigationHistoryProvider"
    )
  }
  return context
}
