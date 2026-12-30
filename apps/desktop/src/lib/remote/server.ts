import { isTauri } from "@tauri-apps/api/core"
import { z } from "zod"
import { useGroupStore } from "@/lib/chat/groups"
import { useChatStore } from "@/lib/chat/store"
import { answerComputer } from "@/lib/computers/answers"
import { callDesktop, onDesktopEvent } from "@/lib/desktop"
import { errorMessage, showError } from "@/lib/errors"
import { answerOutside } from "@/lib/outside/tools"
import { useProjectStore } from "@/lib/projects/store"
import { refreshProviders } from "@/lib/remote/config"
import { createHandlers } from "@/lib/remote/methods"
import { createPeer, type Peer } from "@/lib/remote/rpc"
import { startTerminalNews } from "@/lib/remote/terminals"
import { readHeads, setHost } from "@/lib/remote/world"
import { useOnePassword } from "@/lib/secrets/one-password"
import { deliverHook } from "@/lib/workflows/hooks"
import {
  type RemoteEvent,
  remoteEventSchema,
  remoteHostSchema,
} from "@/models/remote"

/** Long enough to send a burst of changes as one, too short to notice. */
const TOUCH_EVERY_MS = 120
const REFRESH_PROVIDERS_AFTER_MS = 10 * 60_000

type Connection = { peer: Peer; close: () => void }

const connections = new Map<number, Connection>()
let touching: ReturnType<typeof setTimeout> | undefined
let refreshedAt = 0

/** Sends every connection what changed, a moment later so changes add up. */
function touchSoon(): void {
  if (touching || !connections.size) return
  touching = setTimeout(touchAll, TOUCH_EVERY_MS)
}

function touchAll(): void {
  clearTimeout(touching)
  touching = undefined
  for (const { peer } of connections.values()) peer.touch()
}

/**
 * Sends one batch at a time, since the desktop's commands can overtake each
 * other. What is said meanwhile goes together in the next one.
 */
function createOutbox(connection: number): {
  send: (message: Record<string, unknown>) => void
  close: () => void
} {
  let frames: string[] = []
  let isSending = false
  let isClosed = false

  const flush = async (): Promise<void> => {
    if (isSending) return
    isSending = true
    while (frames.length && !isClosed) {
      const batch = frames
      frames = []
      await callDesktop(
        "remote_send",
        { connection, frames: batch },
        z.null()
      ).catch(() => {
        // An app that missed something has to start over.
        isClosed = true
        void callDesktop("remote_close", { connection }, z.null()).catch(
          () => undefined
        )
      })
    }
    isSending = false
  }

  return {
    send: (message) => {
      if (isClosed) return
      frames.push(JSON.stringify(message))
      void flush()
    },
    close: () => {
      isClosed = true
      frames = []
    },
  }
}

function connect(
  id: number,
  {
    canOperate,
    canUseTerminals,
  }: { canOperate: boolean; canUseTerminals: boolean }
): void {
  const { send, close } = createOutbox(id)
  const peer: Peer = createPeer(
    createHandlers({
      connection: id,
      canOperate,
      canUseTerminals,
      touch: () => {
        peer.touch()
        // What it chose for a chat shows in the other apps too.
        touchSoon()
      },
    }),
    send
  )
  connections.set(id, {
    peer,
    close: () => {
      close()
      peer.close()
    },
  })
  void readHeads().then(touchSoon)
  if (Date.now() - refreshedAt > REFRESH_PROVIDERS_AFTER_MS) {
    refreshedAt = Date.now()
    void refreshProviders().then(touchSoon)
  }
}

function handle(event: RemoteEvent): void {
  if (event.type === "opened") connect(event.id, event)
  else if (event.type === "message") {
    connections.get(event.id)?.peer.receive(event.text)
  } else if (event.type === "asked") {
    void reply(event)
  } else if (event.type === "closed") {
    connections.get(event.id)?.close()
    connections.delete(event.id)
  }
}

/**
 * Does what another computer asks (FR-RM-3), what a webhook's request asks of
 * a workflow (FR-OR-8), or what an outside agent calls (FR-OR-9), and says how
 * that went. None reaches the others' methods.
 */
async function reply({
  id,
  from,
  method,
  payload,
}: Extract<RemoteEvent, { type: "asked" }>): Promise<void> {
  const work =
    from === "hook"
      ? method === "deliver"
        ? deliverHook(payload)
        : Promise.reject(new Error("Webhooks only deliver."))
      : from === "outside"
        ? answerOutside(method, payload)
        : answerComputer(method, payload)
  const said = await work.then(
    (answer) => ({ answer, error: null }),
    (error: unknown) => ({ answer: null, error: errorMessage(error) })
  )
  await callDesktop("remote_answer", { id, ...said }, z.null()).catch(
    // That computer is told when it takes too long.
    () => undefined
  )
}

/** Lets T3 Code's apps on other devices use rcode, when it's turned on. */
export async function startRemote(): Promise<void> {
  if (!isTauri()) return
  // An app can connect before the desktop said who this is, and waits for it.
  let early: RemoteEvent[] | undefined = []
  const { ready } = onDesktopEvent(
    "remote-event",
    remoteEventSchema,
    (event) => (early ? void early.push(event) : handle(event))
  )
  useChatStore.subscribe(touchSoon)
  useProjectStore.subscribe(touchSoon)
  useGroupStore.subscribe(touchSoon)
  useOnePassword.subscribe(touchSoon)
  try {
    await ready
    await startTerminalNews()
    setHost(await callDesktop("remote_ready", {}, remoteHostSchema))
    const waiting = early
    early = undefined
    waiting.forEach(handle)
  } catch (error) {
    showError(error, "Remote access couldn’t start")
  }
}
