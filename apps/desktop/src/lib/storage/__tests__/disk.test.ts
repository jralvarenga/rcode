import { describe, expect, test } from "bun:test"

import {
  diskCells,
  diskLevel,
  diskWarning,
  dismissDisk,
  formatBytes,
  summarizeDisk,
  type Volume,
} from "@/lib/storage/disk"

const GiB = 1024 ** 3
const TB = 1000 * GiB

function volume(freeGiB: number, overrides: Partial<Volume> = {}): Volume {
  return {
    freeBytes: freeGiB * GiB,
    totalBytes: TB,
    hasData: true,
    ...overrides,
  }
}

describe("diskLevel", () => {
  test("is full under 5 GiB and low under 20 GiB on a large disk", () => {
    expect(diskLevel("ok", volume(4))).toBe("full")
    expect(diskLevel("ok", volume(10))).toBe("low")
    expect(diskLevel("ok", volume(30))).toBe("ok")
  })

  test("uses a share of a small disk", () => {
    const small = { freeBytes: 4 * GiB, totalBytes: 40 * GiB }
    expect(diskLevel("ok", small)).toBe("low")
    expect(diskLevel("ok", { ...small, freeBytes: GiB })).toBe("full")
  })

  test("leaves a level only well above where it was entered", () => {
    expect(diskLevel("ok", volume(5.5))).toBe("low")
    expect(diskLevel("full", volume(5.5))).toBe("full")
    expect(diskLevel("full", volume(7))).toBe("low")
    expect(diskLevel("low", volume(22))).toBe("low")
    expect(diskLevel("low", volume(26))).toBe("ok")
  })
})

describe("summarizeDisk", () => {
  test("picks the volume under the most pressure", () => {
    const full = volume(2, { hasData: false, totalBytes: 50 * GiB })
    const summary = summarizeDisk("ok", [volume(3), full])
    expect(summary.level).toBe("full")
    expect(summary.volume).toBe(full)
  })

  test("has nothing to say without volumes", () => {
    expect(summarizeDisk("full", [])).toEqual({
      level: "ok",
      volume: undefined,
      volumes: [],
    })
  })
})

describe("diskWarning", () => {
  const now = new Date(2026, 11, 24, 15, 30).getTime()

  test("shows only when the disk is full", () => {
    expect(diskWarning("full", null, now).isShown).toBe(true)
    expect(diskWarning("low", null, now).isShown).toBe(false)
  })

  test("hides until it clears, then lets go of the dismissal", () => {
    const dismissal = dismissDisk("untilClear", now)
    expect(diskWarning("full", dismissal, now)).toEqual({
      isShown: false,
      dismissal,
    })
    expect(diskWarning("low", dismissal, now)).toEqual({
      isShown: false,
      dismissal: null,
    })
  })

  test("hides for an hour, and until 9:00 tomorrow", () => {
    const hour = dismissDisk("hour", now)
    expect(diskWarning("full", hour, now + 59 * 60_000).isShown).toBe(false)
    expect(diskWarning("full", hour, now + 60 * 60_000).isShown).toBe(true)

    const tomorrow = dismissDisk("tomorrow", now)
    expect(tomorrow.until).toBe(new Date(2026, 11, 25, 9).getTime())
  })
})

test("formatBytes uses powers of 1000", () => {
  expect(formatBytes(0)).toBe("0 B")
  expect(formatBytes(1500)).toBe("1.5 KB")
  expect(formatBytes(4_200_000_000)).toBe("4.2 GB")
})

describe("diskCells", () => {
  const count = (cells: string[], kind: string) =>
    cells.filter((cell) => cell === kind).length

  test("splits the disk by what uses it", () => {
    const cells = diskCells({ totalBytes: 1000, freeBytes: 400 }, 100, 100)
    expect(cells).toHaveLength(100)
    expect(count(cells, "own")).toBe(10)
    expect(count(cells, "used")).toBe(50)
    expect(count(cells, "free")).toBe(40)
  })

  test("shows small parts, and none that aren't there", () => {
    const small = diskCells({ totalBytes: 1e12, freeBytes: 1e6 }, 1e6, 100)
    expect(count(small, "own")).toBe(1)
    expect(count(small, "free")).toBe(1)
    const empty = diskCells({ totalBytes: 1e12, freeBytes: 997e9 }, 1e9, 120)
    expect(count(empty, "own")).toBe(1)
    expect(count(empty, "used")).toBe(1)
    expect(count(empty, "free")).toBe(118)
    const none = diskCells({ totalBytes: 1000, freeBytes: 0 }, 0, 100)
    expect(count(none, "used")).toBe(100)
  })
})
