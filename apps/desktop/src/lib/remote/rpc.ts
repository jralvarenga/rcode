import { errorMessage } from "@/lib/errors"
import { type RequestId, rpcMessageSchema } from "@/models/remote-protocol"

/** An answer the app expects and knows how to show, by its `_tag`. */
export class RpcFailure extends Error {
  readonly error: Record<string, unknown>

  constructor(error: Record<string, unknown> & { message: string }) {
    super(error.message)
    this.error = error
  }
}

/**
 * Says no in a way apps don't try again after, unlike with other errors. They
 * show the message.
 */
export function refusal(message: string): RpcFailure {
  return refuseFor("orchestration:operate", message)
}

/** The same, naming what the device wasn't given when it paired. */
export function refuseFor(permission: string, message: string): RpcFailure {
  return new RpcFailure({
    _tag: "EnvironmentAuthorizationError",
    message,
    // Older apps can't read a refusal with a scope that is newer than them.
    requiredScope:
      permission === "source-control:write"
        ? "orchestration:operate"
        : permission,
    requiredPermission: permission,
  })
}

/**
 * Something an app follows. `pull` returns what is new since it was last
 * called, so an app that reads slowly gets the latest instead of a backlog.
 */
export type RemoteStream = {
  pull: () => unknown[]
  /** `isCanceled` when the app asked to stop, not when it's just gone. */
  close?: (isCanceled: boolean) => void
  /** Gets a way to say that something is new, for what can't wait its turn. */
  start?: (touch: () => void) => void
  /** Whether nothing more will come once `pull` returns nothing. */
  isDone?: () => boolean
}

export type RpcHandlers = {
  /** Answers one call. */
  call: (method: string, payload: unknown) => Promise<unknown>
  /** Opens a stream, or returns nothing for a method that isn't one. */
  open: (method: string, payload: unknown) => RemoteStream | undefined
}

export type Peer = {
  receive: (text: string) => void
  /** Sends what is new in every stream. */
  touch: () => void
  /** Closes every stream, once the app is gone. */
  close: () => void
}

type Open = RemoteStream & {
  /** Whether the app still has to say it got the last of it. */
  isWaiting: boolean
}

/** Speaks Effect's RPC protocol with one app, which T3 Code's apps use. */
export function createPeer(
  { call, open }: RpcHandlers,
  send: (message: Record<string, unknown>) => void
): Peer {
  const streams = new Map<RequestId, Open>()

  const fail = (requestId: RequestId, error: unknown): void => {
    const cause =
      error instanceof RpcFailure
        ? { _tag: "Fail", error: error.error }
        : { _tag: "Die", defect: errorMessage(error) }
    send({
      _tag: "Exit",
      requestId,
      exit: { _tag: "Failure", cause: [cause] },
    })
  }

  const succeed = (requestId: RequestId, value: unknown): void =>
    send({
      _tag: "Exit",
      requestId,
      // JSON leaves out an undefined value, which apps then can't read.
      exit: { _tag: "Success", value: value ?? null },
    })

  const end = (requestId: RequestId, isCanceled = false): void => {
    streams.get(requestId)?.close?.(isCanceled)
    streams.delete(requestId)
  }

  const pump = (requestId: RequestId): void => {
    const stream = streams.get(requestId)
    if (!stream || stream.isWaiting) return
    try {
      const values = stream.pull()
      if (!values.length) {
        if (!stream.isDone?.()) return
        end(requestId)
        succeed(requestId, null)
        return
      }
      stream.isWaiting = true
      send({ _tag: "Chunk", requestId, values })
    } catch (error) {
      end(requestId)
      fail(requestId, error)
    }
  }

  const request = (requestId: RequestId, method: string, payload: unknown) => {
    try {
      const stream = open(method, payload)
      if (stream) {
        streams.set(requestId, { ...stream, isWaiting: false })
        stream.start?.(() => pump(requestId))
        pump(requestId)
        return
      }
    } catch (error) {
      fail(requestId, error)
      return
    }
    call(method, payload).then(
      (value) => succeed(requestId, value),
      (error: unknown) => fail(requestId, error)
    )
  }

  return {
    receive: (text) => {
      for (const message of readMessages(text)) {
        if (message._tag === "Request") {
          request(message.id, message.tag, message.payload)
        } else if (message._tag === "Ack") {
          const stream = streams.get(message.requestId)
          if (stream) stream.isWaiting = false
          pump(message.requestId)
        } else if (message._tag === "Interrupt") {
          end(message.requestId, true)
        } else if (message._tag === "Ping") {
          send({ _tag: "Pong" })
        }
      }
    },
    touch: () => {
      for (const requestId of [...streams.keys()]) pump(requestId)
    },
    close: () => {
      for (const requestId of [...streams.keys()]) end(requestId)
    },
  }
}

/** Reads one message or a list of them, leaving out what it doesn't know. */
function readMessages(text: string) {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return []
  }
  return (Array.isArray(parsed) ? parsed : [parsed]).flatMap((message) => {
    const known = rpcMessageSchema.safeParse(message)
    return known.success ? [known.data] : []
  })
}
