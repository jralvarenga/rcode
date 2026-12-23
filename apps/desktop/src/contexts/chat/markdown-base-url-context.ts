import { createContext } from "react"

/** A GitHub document's permalink for relative links. */
export const MarkdownBaseUrlContext = createContext<string | undefined>(
  undefined
)
