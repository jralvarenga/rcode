import { describe, expect, test } from "bun:test"
import { GuestError, readArrival } from "@/guest/api"

describe("readArrival", () => {
  test("reads the token the link holds", () => {
    const token = `${"aB3_-".repeat(8)}xyz`
    expect(readArrival(`#${token}`)).toEqual({ kind: "token", token })
  })

  test("reads the share a reload comes back to", () => {
    const shareId = "b".repeat(32)
    expect(readArrival(`#share=${shareId}`)).toEqual({
      kind: "share",
      shareId,
    })
  })

  test("anything else is no link", () => {
    expect(readArrival("")).toEqual({ kind: "none" })
    expect(readArrival("#<script>")).toEqual({ kind: "none" })
    expect(readArrival(`#${"A".repeat(64)}`)).toEqual({ kind: "none" })
    expect(readArrival(`#${"a".repeat(42)}=`)).toEqual({ kind: "none" })
  })
})

describe("GuestError", () => {
  test("says a refusal in words, and something for one it doesn't know", () => {
    expect(new GuestError("used").message).toContain("another browser")
    expect(new GuestError("whatever").message).toBe(
      "Something went wrong. Try again."
    )
  })
})
