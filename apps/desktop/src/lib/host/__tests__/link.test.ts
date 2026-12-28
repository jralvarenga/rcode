import { afterEach, expect, test } from "bun:test"
import type { ServerWebSocket } from "bun"

import { Channel } from "@/lib/host/channel"
import { packFrame, unpackFrame } from "@/lib/host/frame"
import { type Link, type Loss, openLink, PROTOCOL } from "@/lib/host/link"

type Socket = ServerWebSocket<unknown>

let server: ReturnType<typeof Bun.serve> | undefined
let link: Link | undefined
afterEach(() => {
  link?.close()
  server?.stop(true)
})

/** A server that greets a page and does `onMessage` with what it says. */
async function connect({
  hello = { ready: { protocol: PROTOCOL, version: "1.0.0" } } as unknown,
  onMessage = (_socket: Socket, _message: string | Buffer): void => undefined,
  onLeave = async (): Promise<void> => undefined,
} = {}) {
  let socket: Socket | undefined
  server = Bun.serve({
    port: 0,
    fetch: (request, server) =>
      server.upgrade(request, { data: undefined })
        ? undefined
        : new Response(null, { status: 400 }),
    websocket: {
      open(opened) {
        socket = opened
        opened.send(JSON.stringify(hello))
      },
      message: onMessage,
    },
  })
  const events: unknown[] = []
  const losses: Loss[] = []
  link = await openLink(`ws://127.0.0.1:${server.port}`, {
    onEvent: (name, payload) => events.push([name, payload]),
    onLeave,
    onLost: (loss) => losses.push(loss),
  })
  const say = (message: unknown) => socket?.send(JSON.stringify(message))
  return { link, events, losses, say, drop: () => socket?.close() }
}

const wait = (ms = 30) => new Promise((resolve) => setTimeout(resolve, ms))

test("each answer goes to the call it's for", async () => {
  const waiting: { id: number; command: string }[] = []
  const { link } = await connect({
    onMessage(socket, message) {
      waiting.push(JSON.parse(String(message)))
      if (waiting.length < 2) return
      const [first, second] = waiting
      socket.send(JSON.stringify({ id: second?.id, ok: second?.command }))
      socket.send(JSON.stringify({ id: first?.id, error: "Not that one." }))
    },
  })
  const [one, two] = await Promise.allSettled([
    link.invoke("one", {}),
    link.invoke("two", {}),
  ])
  expect(one).toMatchObject({ reason: { message: "Not that one." } })
  expect(two).toMatchObject({ value: "two" })
})

test("a channel gets what a command sends, as text or as bytes", async () => {
  const { link } = await connect({
    onMessage(socket, message) {
      const { id, arguments: sent } = JSON.parse(String(message))
      const { channel } = sent.output
      socket.send(JSON.stringify({ channel, ok: { seq: 1 } }))
      socket.send(packFrame({ channel }, new Uint8Array([7])))
      socket.send(JSON.stringify({ id, ok: null }))
    },
  })
  const received: unknown[] = []
  await link.invoke("open", { output: new Channel((it) => received.push(it)) })
  expect(received[0]).toEqual({ seq: 1 })
  expect(new Uint8Array(received[1] as ArrayBuffer)).toEqual(
    new Uint8Array([7])
  )
})

test("a file goes with its headers", async () => {
  const { link } = await connect({
    onMessage(socket, message) {
      const copy = new Uint8Array(message as Buffer).buffer
      const { header, bytes } = unpackFrame(copy)
      const { id, headers } = header as { id: number; headers: unknown }
      socket.send(JSON.stringify({ id, ok: [headers, bytes.byteLength] }))
    },
  })
  const payload = { headers: { name: "a" }, bytes: new Uint8Array(3) }
  expect(await link.invoke("save", {}, payload)).toEqual([{ name: "a" }, 3])
})

test("a page saves before it leaves the chats to another", async () => {
  const said: string[] = []
  let saving: Link | undefined
  const { losses, events, say, link } = await connect({
    onMessage(socket, message) {
      const { id, command } = JSON.parse(String(message))
      said.push(command)
      socket.send(JSON.stringify({ id, ok: null }))
    },
    onLeave: async () => {
      await saving?.invoke("save", {})
    },
  })
  saving = link
  say({ event: "news", payload: 1 })
  say({ leave: "taken" })
  await wait()
  expect(events).toEqual([["news", 1]])
  expect(said).toEqual(["save"])
  expect(losses).toEqual(["taken"])
})

test("a command never fails because the server went away", async () => {
  const { link, losses, drop } = await connect()
  let isSettled = false
  const settle = () => {
    isSettled = true
  }
  link.invoke("send", {}).then(settle, settle)
  await wait()
  drop()
  await wait()
  link.invoke("after", {}).then(settle, settle)
  await wait()
  expect(losses).toEqual(["gone"])
  expect(isSettled).toBe(false)
})

test("a page isn't let in where it can't work", async () => {
  await expect(connect({ hello: { refused: "taken" } })).rejects.toMatchObject({
    loss: "taken",
  })
  const hello = { ready: { protocol: PROTOCOL + 1, version: "9.0.0" } }
  await expect(connect({ hello })).rejects.toThrow("rcode 9.0.0")
})
