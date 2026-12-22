import { expect, test } from "bun:test"

import { fileName, formatClock, isLocalVideo } from "@/lib/chat/media"

test("a video is a local path or file address with a video extension", () => {
  expect(isLocalVideo("/Users/me/demo.mp4")).toBe(true)
  expect(isLocalVideo("out/Recording.MOV")).toBe(true)
  expect(isLocalVideo("file:///tmp/clip.webm")).toBe(true)
  expect(isLocalVideo("/tmp/clip.m4v?t=3")).toBe(true)
  expect(isLocalVideo("C:/Users/me/clip.mp4")).toBe(true)
  expect(isLocalVideo("C:\\Users\\me\\clip.mp4")).toBe(true)
})

test("web addresses and other files are never videos", () => {
  expect(isLocalVideo("https://example.com/clip.mp4")).toBe(false)
  expect(isLocalVideo("data:video/mp4;base64,AAAA")).toBe(false)
  expect(isLocalVideo("/tmp/shot.png")).toBe(false)
  expect(isLocalVideo("/tmp/mp4")).toBe(false)
})

test("names a file by the end of its path", () => {
  expect(fileName("/tmp/out/Screen%20Recording.mov")).toBe(
    "Screen Recording.mov"
  )
  expect(fileName("clip.mp4#t=2")).toBe("clip.mp4")
  expect(fileName("out\\demo.mp4")).toBe("demo.mp4")
})

test("writes a length as a clock", () => {
  expect(formatClock(7.4)).toBe("0:07")
  expect(formatClock(62)).toBe("1:02")
  expect(formatClock(3723)).toBe("1:02:03")
  expect(formatClock(Number.NaN)).toBe("")
})
