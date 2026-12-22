import { focusManager, QueryClient } from "@tanstack/react-query"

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

/** The app-wide cache. Everything it reads comes from local commands. */
export const queryClient = new QueryClient({
  defaultOptions: {
    queries: { networkMode: "always", retry: false },
    mutations: { networkMode: "always" },
  },
})
