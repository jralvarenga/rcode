import { expect, test } from "bun:test"

import {
  detectSecret,
  detectSecrets,
  findSecretReferences,
  nameProblem,
  secretReference,
  uniqueName,
} from "@/lib/secrets/detect"

// Made up, in the shapes of real keys.
const github = `ghp_${"ABcd12".repeat(6)}`
const stripe = `sk_test_${"QWer45".repeat(5)}`
const huggingFace = `hf_${"ABcdEF".repeat(5)}abcd`

test("a known key is recognized and named after its kind", () => {
  expect(detectSecret(github)).toEqual({ value: github, name: "GITHUB_TOKEN" })
  expect(detectSecret(`  ${stripe}\n`)).toEqual({
    value: stripe,
    name: "STRIPE_SECRET_KEY",
  })
  expect(detectSecret(huggingFace)?.name).toBe("HF_TOKEN")
})

test("a NAME=value line keeps its own name", () => {
  expect(detectSecret(`export DEPLOY_TOKEN="${github}" # ci`)).toEqual({
    value: github,
    name: "DEPLOY_TOKEN",
  })
})

test("what only looks like a key is left alone", () => {
  for (const text of [
    "",
    "Fix the GitHub token check",
    `ghp_${"abcdef".repeat(6)}`,
    `ghp_${"ABcd12".repeat(5)}`,
    `${github} and more`,
    `sk_test_${"camelCaseName".repeat(2)}`,
    `NEXT_PUBLIC_STRIPE=${stripe}`,
    `VITE_TOKEN=${github}`,
    `https://example.com/${github}`,
  ]) {
    expect(detectSecret(text)).toBeNull()
  }
})

test("keys come out of a paste and the rest stays", () => {
  const paste = `Use these:\n${github}\nSTRIPE=${stripe}\nthanks`
  const found = detectSecrets(paste)
  expect(found?.secrets.map(({ name, line }) => [name, line])).toEqual([
    ["GITHUB_TOKEN", github],
    ["STRIPE", `STRIPE=${stripe}`],
  ])
  expect(found?.text).toBe("Use these:\nthanks")
  expect(detectSecrets(github)?.text).toBe("")
  expect(detectSecrets("Nothing to see here\nat all")).toBeNull()
})

test("a key's name works as a variable and never looks like a key", () => {
  expect(nameProblem("GITHUB_TOKEN", [])).toBeNull()
  expect(nameProblem("GITHUB_TOKEN", ["GITHUB_TOKEN"])).toBe("taken")
  expect(nameProblem("1TOKEN", [])).toBe("invalid")
  expect(nameProblem("MY TOKEN", [])).toBe("invalid")
  expect(nameProblem(github, [])).toBe("invalid")
  expect(uniqueName("TOKEN", new Set(["TOKEN", "TOKEN_2"]))).toBe("TOKEN_3")
})

test("a message's references are found to show as chips", () => {
  const file = `/Users/me/Library/rcode/secrets/${"a1".repeat(16)}`
  const text = `Deploy with ${secretReference("GITHUB_TOKEN", file)}.`
  expect(findSecretReferences(text)).toEqual([
    {
      name: "GITHUB_TOKEN",
      file,
      start: 12,
      end: text.length - 1,
    },
  ])
  expect(findSecretReferences("saved in `/tmp/x`; never print it)")).toEqual([])
})
