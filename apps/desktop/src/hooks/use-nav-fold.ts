import { useMatchRoute } from "@tanstack/react-router"
import { type UIEvent, useState, type WheelEvent } from "react"

/** How far the list scrolls before the pages fold. */
const FOLD_AT = 8

interface NavFold {
  isFolded: boolean
  /** Goes on what scrolls under the pages. */
  scrollHandlers: {
    onScroll: (event: UIEvent<HTMLElement>) => void
    onWheel: (event: WheelEvent<HTMLElement>) => void
  }
}

/**
 * Whether the sidebar's pages are folded into one row of icons. They're whole
 * on Home and New chat, until the list is scrolled or an agent starts to work,
 * and again when it's scrolled up from its start. `working` is how many agents
 * work, missing until the chats are listed.
 */
export function useNavFold(working: number | undefined): NavFold {
  const matchRoute = useMatchRoute()
  const isHome = Boolean(matchRoute({ to: "/" }))
  const isNewChat = Boolean(matchRoute({ to: "/new" }))
  const isResting = isHome || isNewChat
  const [isPutAway, setPutAway] = useState(false)
  const [last, setLast] = useState({ isResting, working })

  if (last.isResting !== isResting || last.working !== working) {
    setLast({ isResting, working })
    if (isResting !== last.isResting) setPutAway(false)
    else if (last.working !== undefined && Number(working) > last.working) {
      setPutAway(true)
    }
  }

  return {
    isFolded: !isResting || isPutAway,
    scrollHandlers: {
      onScroll: ({ currentTarget }) => {
        if (currentTarget.scrollTop > FOLD_AT) setPutAway(true)
      },
      // Folding makes the list taller, which can end its scroll by itself. So
      // only the person scrolling up opens them, never the list being at 0.
      onWheel: ({ currentTarget, deltaY }) => {
        if (deltaY < 0 && currentTarget.scrollTop <= 0) setPutAway(false)
      },
    },
  }
}
