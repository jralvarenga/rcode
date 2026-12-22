import {
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react"

type Arrival = { current: boolean }

/** Outside a conversation everything is new when it appears. */
const ArrivalContext = createContext<Arrival>({ current: true })

interface Props {
  /** Whether what is there from the start is new too. */
  startsNew: boolean
  children: ReactNode
}

/**
 * Tells what arrives in a conversation from what was already there when it
 * opened, so only the first animates in.
 */
export function ArrivalProvider({ startsNew, children }: Props) {
  const arrival = useRef(startsNew)

  useEffect(() => {
    arrival.current = true
  }, [])

  return <ArrivalContext value={arrival}>{children}</ArrivalContext>
}

/** Returns whether this component appeared after its conversation opened. */
export function useIsNew(): boolean {
  const arrival = useContext(ArrivalContext)
  const [isNew] = useState(() => arrival.current)
  return isNew
}
