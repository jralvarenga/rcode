import {
  useCatMoment,
  useFidgets,
  usePets,
  useSteady,
} from "@repo/ui/hooks/mascot/use-cat-moments"
import type { CatAnimation } from "@repo/ui/lib/mascot/frames"
import { useCallback, useEffect, useRef, useState } from "react"
import { useChatTasks } from "@/hooks/chat/use-chat-tasks"
import { isOver } from "@/lib/chat/delegates"
import { useChatStore } from "@/lib/chat/store"
import { chatMood, endingMood } from "@/lib/mascot/mood"

/** The shortest a pose for the agent's work shows. */
const HOLD_MS = 1200
/** How long nothing has to happen before she naps. */
const NAP_AFTER_MS = 3 * 60_000
/** Pointing at her again this soon doesn't make her wave again. */
const WAVE_AGAIN_MS = 8000

/** She says hello once each time rcode opens. */
let hasGreeted = false

interface Options {
  /** The chat whose agent she follows. Without one, she's just there. */
  chatId?: string
  /** Whether something is written in the composer, which she reads. */
  isWriting: boolean
  /** Whether she waves the first time she's seen. */
  greets?: boolean
}

/**
 * What the cat on the composer does: what the agent is doing, a moment for
 * each message sent and each reply that ends, and fidgets and naps while
 * nothing happens. She can be pointed at and petted.
 */
export function useComposerCat({ chatId, isWriting, greets }: Options) {
  const chat = useChatStore(({ chats }) => (chatId ? chats[chatId] : undefined))
  const hasTasks = useChatTasks(chatId ?? "").some(
    ({ status }) => !isOver(status)
  )
  const mood = useSteady(chatMood(chat, hasTasks), HOLD_MS)
  const { moment, play } = useCatMoment()
  const { pet, purr } = usePets(play)
  const [isNapping, setNapping] = useState(false)
  /** When she last had something to see, which keeps her awake. */
  const [awakeSince, setAwakeSince] = useState(Date.now)
  const wavedAt = useRef(Number.NEGATIVE_INFINITY)
  const isQuiet = !mood && !isWriting

  useEffect(() => {
    if (!greets || hasGreeted) return
    hasGreeted = true
    play("paw-wave")
  }, [greets, play])

  // A message going out, and how its reply ended.
  const turn = chat?.turns.at(-1)
  const seen = useRef<{ id?: string; status?: string }>(undefined)
  useEffect(() => {
    const before = seen.current
    seen.current = { id: turn?.id, status: turn?.status }
    if (!before) return
    if (turn?.id !== before.id) {
      if (turn?.status === "running") play("happy-hop")
      return
    }
    if (before.status !== "running" || turn?.status === "running") return
    const ending = endingMood(turn?.status)
    if (ending) play(ending, ending === "error" ? 2 : 1)
  }, [turn?.id, turn?.status, play])

  // Anything going on wakes her up, and the quiet counts from when it ends.
  useEffect(() => {
    setAwakeSince(Date.now())
    if (!isQuiet) setNapping(false)
  }, [isQuiet])

  useEffect(() => {
    if (!isQuiet || isNapping) return
    const timer = window.setTimeout(
      () => setNapping(true),
      Math.max(0, awakeSince + NAP_AFTER_MS - Date.now())
    )
    return () => window.clearTimeout(timer)
  }, [isQuiet, isNapping, awakeSince])

  useFidgets(isQuiet && !isNapping && !moment, play)

  const wake = useCallback((): boolean => {
    setAwakeSince(Date.now())
    if (!isNapping) return false
    setNapping(false)
    return true
  }, [isNapping])

  /** Pointed at, she wakes up with a stretch, or waves when she's free. */
  const point = useCallback(() => {
    if (wake()) {
      play("stretch")
      return
    }
    if (moment || mood || Date.now() - wavedAt.current < WAVE_AGAIN_MS) return
    wavedAt.current = Date.now()
    play("paw-wave")
  }, [wake, moment, mood, play])

  const stroke = useCallback(() => {
    wake()
    pet()
  }, [wake, pet])

  const rest: CatAnimation = isNapping ? "nap" : isWriting ? "reading" : "idle"

  return {
    animation: moment ?? mood ?? rest,
    /** What she says while she purrs. */
    purr: moment === "purr" ? purr : undefined,
    point,
    pet: stroke,
  }
}
