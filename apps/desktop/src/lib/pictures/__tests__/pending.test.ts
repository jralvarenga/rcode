import { afterAll, beforeEach, describe, expect, test } from "bun:test"

import {
  dropPictures,
  pendingAddress,
  settlePictures,
  splitPictures,
  takePictures,
  withPictures,
} from "@/lib/pictures/pending"

type Sent = { page?: string; folder?: string; name: string }

/** Stands in for the Rust side, which sends each picture to its host. */
const sent: Sent[] = []
let answer: (picture: Sent) => string = ({ name }) => `https://host/${name}`
const before = Reflect.get(globalThis, "window")
Reflect.set(globalThis, "window", {
  __TAURI_INTERNALS__: {
    invoke: async (
      command: string,
      _args: unknown,
      options: { headers: Record<string, string> }
    ) => {
      if (command !== "send_picture") throw new Error(command)
      const read = (name: string) =>
        options.headers[name] && decodeURIComponent(options.headers[name])
      const picture = {
        page: read("page"),
        folder: read("folder"),
        name: read("file-name") ?? "",
      }
      sent.push(picture)
      return answer(picture)
    },
  },
})
afterAll(() => void Reflect.set(globalThis, "window", before))

const page = "https://github.com/me/app/issues/1"

function add(...names: string[]) {
  return takePictures(
    names.map((name) => new File(["x"], name, { type: "image/png" }))
  )
}

beforeEach(() => {
  sent.length = 0
  answer = ({ name }) => `https://host/${name}`
})

describe("pictures in a text that isn't sent", () => {
  test("go after the text, and get their addresses when it's sent", async () => {
    const text = withPictures("Look:", add("one.png", "two [x].png"))
    expect(sent).toEqual([])
    expect(await settlePictures({ page }, text)).toBe(
      "Look:\n\n![one](https://host/one.png)\n\n![two \\[x\\]](https://host/two [x].png)"
    )
    expect(sent.map(({ page }) => page)).toEqual([page, page])
  })

  test("can be all there is", async () => {
    const text = withPictures("  ", add("one.png"))
    expect(await settlePictures({ page }, text)).toBe(
      "![one](https://host/one.png)"
    )
  })

  test("get a description where the editor gave none", async () => {
    const [picture] = add("shot.png")
    const address = picture ? pendingAddress(picture) : ""
    const text = `a ![](${address}) b ![mine](${address} "title") <img src="${address}" width="5" />`
    expect(await settlePictures({ folder: "/app" }, text)).toBe(
      'a ![shot](https://host/shot.png) b ![mine](https://host/shot.png "title") <img src="https://host/shot.png" width="5" />'
    )
    expect(sent).toEqual([
      { page: undefined, folder: "/app", name: "shot.png" },
    ])
  })

  test("aren't sent twice when the text is sent again", async () => {
    const text = withPictures("", add("one.png", "two.png"))
    answer = ({ name }) => {
      if (name === "two.png") throw new Error("offline")
      return `https://host/${name}`
    }
    await expect(settlePictures({ page }, text)).rejects.toThrow("offline")
    answer = ({ name }) => `https://host/${name}`
    await settlePictures({ page }, text)
    expect(sent.map(({ name }) => name)).toEqual([
      "one.png",
      "two.png",
      "two.png",
    ])
  })

  test("stop the text from going out once they're lost", async () => {
    const text = withPictures("Look:", add("one.png"))
    dropPictures(text)
    await expect(settlePictures({ page }, text)).rejects.toThrow("gone")
    expect(splitPictures(text)).toEqual({
      text: "Look:",
      pictures: [],
      missing: 1,
    })
  })

  test("come apart from the text to be shown", () => {
    const pictures = add("one.png", "two.png")
    const parts = splitPictures(withPictures("Look:", pictures))
    expect(parts).toEqual({ text: "Look:", pictures, missing: 0 })
  })

  test("leave a text without any as it is", async () => {
    const text = "![a](https://x.dev/a.png)"
    expect(await settlePictures({ page }, text)).toBe(text)
    expect(sent).toEqual([])
  })
})

describe("what can be added", () => {
  test("is only pictures, up to 10 MB and ten of them", () => {
    const file = (type: string, size = 1) =>
      new File([new Uint8Array(size)], "a", { type })
    expect(
      takePictures([file("image/png"), file("application/pdf")])
    ).toHaveLength(1)
    expect(takePictures([file("image/png", 10 * 1024 * 1024 + 1)])).toEqual([])
    expect(
      takePictures([file("image/png"), file("image/gif")], 9)
    ).toHaveLength(1)
  })
})
