import { z } from "zod"

import { Channel } from "@/lib/host/channel"
import { packFrame, unpackFrame } from "@/lib/host/frame"

/** Must match `PROTOCOL` in the server. */
export const PROTOCOL = 1
/** The server drops a page that says nothing for longer. */
const PING_EVERY_MS = 15_000
/** A server that says nothing for this long is gone, even if nobody said so. */
const SILENCE_MS = 45_000

const messageSchema = z.union([
  z.object({ ready: z.object({ protocol: z.number(), version: z.string() }) }),
  z.object({ refused: z.string() }),
  z.object({ leave: z.enum(["taken", "stopping"]) }),
  z.object({ event: z.string(), payload: z.unknown() }),
  z.object({ channel: z.number(), ok: z.unknown() }),
  z.object({ id: z.number(), error: z.string() }),
  z.object({ id: z.number(), ok: z.unknown() }),
])

/**
 * Why a page lost its server: another page took the chats, or it's gone, which
 * includes one that is ending or never let this page in.
 */
export type Loss = "taken" | "gone"

export interface Payload {
  headers: Record<string, string>
  bytes: Uint8Array
}

interface LinkOptions {
  onEvent: (name: string, payload: unknown) => void
  /** Saves everything, before another page reads it. */
  onLeave: () => Promise<void>
  onLost: (loss: Loss) => void
}

export interface Link {
  /** Runs a command there. It never answers once the server is gone, since
   * nobody knows whether it ran. */
  invoke: (
    command: string,
    args: Record<string, unknown>,
    payload?: Payload
  ) => Promise<unknown>
  close: () => void
}

type Waiting = {
  resolve: (value: unknown) => void
  reject: (error: Error) => void
}

/** Connects to a server's socket, once it gives this page the chats. */
export function openLink(
  address: string,
  { onEvent, onLeave, onLost }: LinkOptions
): Promise<Link> {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(address)
    socket.binaryType = "arraybuffer"
    const waiting = new Map<number, Waiting>()
    const channels = new Map<number, Channel>()
    let next = 1
    let isOpen = false
    let loss: Loss = "gone"
    let heardAt = Date.now()

    const timer = setInterval(() => {
      if (!isOpen) return
      if (Date.now() - heardAt > SILENCE_MS) end()
      else socket.send("ping")
    }, PING_EVERY_MS)

    /** Ends it at once, since a socket whose network is gone closes late. */
    function end(): void {
      clearInterval(timer)
      socket.onclose = null
      socket.onmessage = null
      socket.close()
      waiting.clear()
      channels.clear()
      if (isOpen) onLost(loss)
      else reject(new Error("rcode’s server doesn’t answer."))
      isOpen = false
    }

    function close(): void {
      isOpen = false
      end()
    }

    async function leave(reason: "taken" | "stopping"): Promise<void> {
      loss = reason === "taken" ? "taken" : "gone"
      // What can't be saved now is lost either way, and the other page waits.
      await onLeave().catch((error: unknown) =>
        console.warn("Couldn’t save everything before leaving:", error)
      )
      end()
    }

    function handle(header: unknown, bytes?: ArrayBuffer): void {
      const parsed = messageSchema.safeParse(
        // Bytes stand where the JSON of an answer would be.
        bytes && typeof header === "object" ? { ...header, ok: bytes } : header
      )
      if (!parsed.success) {
        console.warn("Left out a message from the server that isn’t known.")
        return
      }
      const message = parsed.data
      if ("ready" in message) {
        if (message.ready.protocol !== PROTOCOL) {
          reject(
            new Error(
              `The server runs rcode ${message.ready.version}, which this one can’t work with. Update both.`
            )
          )
          end()
          return
        }
        isOpen = true
        resolve({ invoke, close })
      } else if ("refused" in message) {
        loss = message.refused === "taken" ? "taken" : "gone"
        reject(new RefusedError(loss))
        end()
      } else if ("leave" in message) {
        void leave(message.leave)
      } else if ("event" in message) {
        onEvent(message.event, message.payload)
      } else if ("channel" in message) {
        channels.get(message.channel)?.onmessage(message.ok)
      } else {
        const call = waiting.get(message.id)
        waiting.delete(message.id)
        if ("error" in message) call?.reject(new Error(message.error))
        else call?.resolve(message.ok)
      }
    }

    function invoke(
      command: string,
      args: Record<string, unknown>,
      payload?: Payload
    ): Promise<unknown> {
      return new Promise((resolve, reject) => {
        if (!isOpen) return
        const id = next++
        waiting.set(id, { resolve, reject })
        const sent = Object.entries(args).map(([name, value]) => {
          if (!(value instanceof Channel)) return [name, value]
          const channel = next++
          channels.set(channel, value)
          value.setCleanup(() => channels.delete(channel))
          return [name, { channel }]
        })
        const request = { id, command, arguments: Object.fromEntries(sent) }
        socket.send(
          payload
            ? (packFrame(
                { ...request, headers: payload.headers },
                payload.bytes
              ).buffer as ArrayBuffer)
            : JSON.stringify(request)
        )
      })
    }

    socket.onmessage = ({ data }: MessageEvent<string | ArrayBuffer>) => {
      heardAt = Date.now()
      if (typeof data === "string") {
        const message: unknown = JSON.parse(data)
        if (message !== "pong") handle(message)
        return
      }
      const { header, bytes } = unpackFrame(data)
      handle(header, bytes)
    }
    socket.onclose = end
  })
}

/** The server let another page keep the chats, or is ending. */
export class RefusedError extends Error {
  readonly loss: Loss

  constructor(loss: Loss) {
    super("rcode’s server didn’t let this page in.")
    this.loss = loss
  }
}
