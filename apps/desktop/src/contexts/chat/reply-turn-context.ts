import { createContext } from "react"

/** The turn that owns watch blocks rendered inside a chat reply. */
export const ReplyTurnContext = createContext<string | undefined>(undefined)
