import { describe, expect, test } from "bun:test"

import {
  editingCommands,
  keyForHost,
  modifierBits,
  readChord,
  readKey,
} from "@/lib/browser/keys"
import { type AxNode, writeOutline } from "@/lib/browser/outline"
import { addressOrSearch, pageName, readAddress } from "@/lib/browser/url"
import { fitPage, pageSize } from "@/lib/browser/viewport"

describe("addresses", () => {
  test("get the scheme people leave out", () => {
    expect(readAddress("example.com/a")).toBe("https://example.com/a")
    expect(readAddress("localhost:3000")).toBe("http://localhost:3000/")
    expect(readAddress("127.0.0.1:80/x")).toBe("http://127.0.0.1/x")
    expect(readAddress("[::1]:4000")).toBe("http://[::1]:4000/")
    expect(readAddress("HTTPS://Example.com")).toBe("https://example.com/")
  })

  test("only open web pages", () => {
    for (const other of [
      "file:///etc/passwd",
      "chrome://settings",
      "javascript:alert(1)",
      "data:text/html,x",
      "two words",
      "word",
      "",
    ]) {
      expect(readAddress(other)).toBeUndefined()
    }
  })

  test("anything else is searched for", () => {
    expect(addressOrSearch("tauri & vite")).toBe(
      "https://duckduckgo.com/?q=tauri%20%26%20vite"
    )
    expect(addressOrSearch("rcode.dev")).toBe("https://rcode.dev/")
    expect(addressOrSearch("  ")).toBeUndefined()
  })

  test("name a tab whose page has no title", () => {
    expect(pageName({ title: "Docs", url: "https://a.dev/" })).toBe("Docs")
    expect(pageName({ title: "", url: "http://localhost:1/x/" })).toBe(
      "localhost:1/x"
    )
    expect(pageName({ title: "about:blank", url: "about:blank" })).toBe(
      "New tab"
    )
  })
})

describe("page size", () => {
  test("follows the view, a preset or its own numbers", () => {
    const room = { width: 500.4, height: 100 }
    expect(pageSize({ mode: "fill" }, room)).toEqual({
      width: 500,
      height: 240,
    })
    expect(pageSize({ mode: "fill" }, undefined).width).toBe(1280)
    expect(
      pageSize({ mode: "preset", preset: "pixel-7", isLandscape: true }, room)
    ).toEqual({ width: 915, height: 412 })
  })

  test("a page is made smaller to fit, never larger", () => {
    const page = { width: 400, height: 800 }
    expect(fitPage(page, { width: 400, height: 400 }).scale).toBe(0.5)
    expect(fitPage(page, { width: 4000, height: 4000 }).scale).toBe(1)
  })
})

describe("keys", () => {
  test("read chords the ways agents write them", () => {
    expect(readChord("Control+a")).toMatchObject({
      key: { code: "KeyA", windowsVirtualKeyCode: 65 },
      modifiers: ["Control"],
    })
    expect(readChord("cmd+shift+ArrowLeft")).toMatchObject({
      key: { key: "ArrowLeft" },
      modifiers: ["Meta", "Shift"],
    })
    expect(readChord("+")?.key.key).toBe("+")
    expect(readChord("Control++")?.key.key).toBe("+")
    expect(readChord(" ")?.key.code).toBe("Space")
    expect(readChord("enter")?.key).toMatchObject({ key: "Enter", text: "\r" })
    expect(readChord("F12")?.key.windowsVirtualKeyCode).toBe(123)
    expect(readChord("Enter+a")).toBeUndefined()
    expect(readChord("Nonsense")).toBeUndefined()
  })

  test("the primary shortcut follows the host and same-platform keys stay unchanged", () => {
    const letter = readKey("a") ?? {
      key: "a",
      code: "KeyA",
      windowsVirtualKeyCode: 65,
    }
    const toMac = keyForHost(letter, ["Control"], false, true)
    expect(editingCommands(toMac.key.key, toMac.modifiers, true)).toEqual([
      "selectAll",
    ])
    expect(
      keyForHost(letter, ["Meta", "Shift"], true, false).modifiers
    ).toEqual(["Control", "Shift"])
    expect(keyForHost(letter, ["Control"], true, true).modifiers).toEqual([
      "Control",
    ])
    expect(keyForHost(letter, ["Control"], false, false).modifiers).toEqual([
      "Control",
    ])
    const meta = { key: "Meta", code: "MetaRight", windowsVirtualKeyCode: 92 }
    expect(keyForHost(meta, ["Meta"], true, false)).toEqual({
      key: { key: "Control", code: "ControlRight", windowsVirtualKeyCode: 17 },
      modifiers: ["Control"],
    })
  })

  test("macOS edits with commands", () => {
    expect(editingCommands("a", ["Meta"], true)).toEqual(["selectAll"])
    expect(editingCommands("ArrowLeft", ["Alt", "Shift"], true)).toEqual([
      "moveWordLeftAndModifySelection",
    ])
    expect(editingCommands("a", ["Meta"], false)).toEqual([])
    expect(modifierBits(["Alt", "Shift"])).toBe(9)
  })
})

describe("outline", () => {
  const node = (
    nodeId: string,
    role: string,
    name = "",
    childIds: string[] = [],
    more: Partial<AxNode> = {}
  ): AxNode => ({
    nodeId,
    role: { value: role },
    name: { value: name },
    childIds,
    backendDOMNodeId: Number(nodeId),
    ...more,
  })

  test("leaves out what says nothing and names what can be acted on", () => {
    const outline = writeOutline([
      node("1", "RootWebArea", "Page", ["2", "5"]),
      node("2", "generic", "", ["3"], { parentId: "1" }),
      node("3", "button", "Save", ["4"], {
        parentId: "2",
        properties: [
          { name: "disabled", value: { value: true } },
          { name: "focusable", value: { value: true } },
        ],
      }),
      node("4", "StaticText", "Save", [], { parentId: "3" }),
      node("5", "textbox", "Email", [], {
        parentId: "1",
        value: { value: "a@b.c" },
      }),
    ])
    expect(outline).toBe(
      '- button "Save" [ref=e3] [disabled]\n- textbox "Email" [ref=e5]: a@b.c'
    )
  })

  test("puts a frame's page in its element", () => {
    const outline = writeOutline(
      [
        node("1", "RootWebArea", "", ["2", "3"]),
        node("2", "Iframe", "Pay", [], { parentId: "1" }),
        node("3", "Iframe", "Ad", [], { parentId: "1" }),
      ],
      [
        {
          owner: 2,
          nodes: [
            node("10", "RootWebArea", "", ["11"]),
            node("11", "link", "Help", [], { parentId: "10" }),
          ],
        },
      ]
    )
    expect(outline.split("\n")).toEqual([
      '- Iframe "Pay" [ref=e2]',
      '  - link "Help" [ref=e11]',
      '- Iframe "Ad" [ref=e3]',
      "  - text: (a page of another site, which can't be read here)",
    ])
  })

  test("is cut before it fills the agent's context", () => {
    const many = Array.from({ length: 2000 }, (_, index) =>
      node(String(index + 2), "link", `Link number ${index}`, [], {
        parentId: "1",
      })
    )
    const outline = writeOutline([
      node(
        "1",
        "RootWebArea",
        "",
        many.map(({ nodeId }) => nodeId)
      ),
      ...many,
    ])
    expect(outline.length).toBeLessThan(20_200)
    expect(outline).toEndWith("read the rest with preview_evaluate)")
  })
})
