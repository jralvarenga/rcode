import { expect, test } from "bun:test"

import { swapKept } from "@/lib/host/kept"

function storageWith(entries: Record<string, string>) {
  const items = new Map(Object.entries(entries))
  return {
    items,
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
    removeItem: (key: string) => void items.delete(key),
    key: (index: number) => [...items.keys()][index] ?? null,
    get length() {
      return items.size
    },
  }
}

test("each computer gets its own tabs and preferences back", () => {
  const storage = storageWith({
    "rcode.tabs": "here's tabs",
    "rcode-preferences": "here's preferences",
    "rcode-theme": "dark",
  })
  swapKept(storage, "here", "studio")
  expect(storage.getItem("rcode.tabs")).toBeNull()
  expect(storage.getItem("rcode-preferences")).toBeNull()
  // How the window looks is the same everywhere.
  expect(storage.getItem("rcode-theme")).toBe("dark")

  storage.setItem("rcode.tabs", "studio's tabs")
  swapKept(storage, "studio", "here")
  expect(storage.getItem("rcode.tabs")).toBe("here's tabs")
  expect(storage.getItem("rcode-preferences")).toBe("here's preferences")

  swapKept(storage, "here", "studio")
  expect(storage.getItem("rcode.tabs")).toBe("studio's tabs")
  expect(storage.getItem("rcode-preferences")).toBeNull()
})

test("nothing read on one computer shows on another", () => {
  const storage = storageWith({
    "rcode.home.limits": "1",
    "rcode.home.pulls": "2",
    "rcode-pull-request-list": "3",
  })
  swapKept(storage, "here", "studio")
  expect([...storage.items.keys()]).toEqual(["rcode.kept.here"])
})

test("staying, or something unreadable, loses nothing", () => {
  const storage = storageWith({ "rcode.tabs": "mine" })
  swapKept(storage, "here", "here")
  expect(storage.getItem("rcode.tabs")).toBe("mine")
  storage.setItem("rcode.kept.studio", "{broken")
  swapKept(storage, "here", "studio")
  swapKept(storage, "studio", "here")
  expect(storage.getItem("rcode.tabs")).toBe("mine")
})
