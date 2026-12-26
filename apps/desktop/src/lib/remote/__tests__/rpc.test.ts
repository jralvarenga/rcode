import { expect, test } from "bun:test"

import { createPeer, type RpcHandlers, refusal } from "@/lib/remote/rpc"

type Message = Record<string, unknown>

function connect(handlers: Partial<RpcHandlers>) {
  const sent: Message[] = []
  const peer = createPeer(
    { call: async () => null, open: () => undefined, ...handlers },
    (message) => sent.push(message)
  )
  const say = (message: unknown) => peer.receive(JSON.stringify(message))
  return { sent, peer, say }
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

test("sends ids back as they came, which apps match by type", async () => {
  const { sent, say } = connect({
    open: (method) => (method === "stream" ? { pull: () => ["a"] } : undefined),
  })
  say({ _tag: "Request", id: 0, tag: "stream", payload: {} })
  say({ _tag: "Request", id: "1", tag: "call", payload: {} })
  await settle()
  expect(sent.map(({ requestId }) => requestId)).toEqual([0, "1"])

  say({ _tag: "Ack", requestId: 0 })
  expect(sent.at(-1)).toEqual({ _tag: "Chunk", requestId: 0, values: ["a"] })
})

test("answers a call with what it returned", async () => {
  const { sent, say } = connect({
    call: async (method, payload) => ({ method, payload }),
  })
  say({ _tag: "Request", id: "1", tag: "a", payload: { b: 1 }, headers: [] })
  await settle()

  expect(sent).toEqual([
    {
      _tag: "Exit",
      requestId: "1",
      exit: { _tag: "Success", value: { method: "a", payload: { b: 1 } } },
    },
  ])
})

test("tells an error the app knows from one it doesn't", async () => {
  const { sent, say } = connect({
    call: async (method) => {
      throw method === "known" ? refusal("No.") : new Error("Broken")
    },
  })
  say({ _tag: "Request", id: "1", tag: "known", payload: {} })
  say({ _tag: "Request", id: "2", tag: "other", payload: {} })
  await settle()

  expect(sent).toMatchObject([
    {
      exit: {
        cause: [
          {
            _tag: "Fail",
            error: { _tag: "EnvironmentAuthorizationError", message: "No." },
          },
        ],
      },
    },
    { exit: { cause: [{ _tag: "Die", defect: "Broken" }] } },
  ])
})

test("sends the next of a stream once the app got the last", () => {
  let news = ["a"]
  let isClosed = false
  const { sent, peer, say } = connect({
    open: () => ({
      pull: () => news.splice(0),
      close: () => {
        isClosed = true
      },
    }),
  })
  say({ _tag: "Request", id: "1", tag: "s", payload: {} })
  news = ["b"]
  peer.touch()
  news.push("c")
  peer.touch()
  expect(sent).toEqual([{ _tag: "Chunk", requestId: "1", values: ["a"] }])

  say({ _tag: "Ack", requestId: "1" })
  expect(sent.at(-1)).toEqual({
    _tag: "Chunk",
    requestId: "1",
    values: ["b", "c"],
  })

  say({ _tag: "Interrupt", requestId: "1" })
  news.push("d")
  peer.touch()
  expect(sent).toHaveLength(2)
  expect(isClosed).toBe(true)
})

test("leaves out messages it can't read", () => {
  const { sent, peer } = connect({})
  peer.receive("not json")
  peer.receive('{"_tag":"Unknown"}')
  peer.receive('[{"_tag":"Ping"}]')
  expect(sent).toEqual([{ _tag: "Pong" }])
})
