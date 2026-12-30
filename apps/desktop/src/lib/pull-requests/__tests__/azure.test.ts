import { describe, expect, test } from "bun:test"

import {
  azureFullName,
  azureRepoUrl,
  decodeName,
  encodeName,
  isAzureHostname,
  isAzureName,
  isOrganization,
  readAzureRepo,
} from "@/lib/pull-requests/azure"

describe("Azure DevOps names", () => {
  test("knows its hosts and nothing that only looks like them", () => {
    for (const host of [
      "dev.azure.com",
      "ssh.dev.azure.com",
      "acme.visualstudio.com",
    ]) {
      expect(isAzureHostname(host)).toBe(true)
    }
    for (const host of ["azure.com", "dev.azure.com.evil.com", "evil.com"]) {
      expect(isAzureHostname(host)).toBe(false)
    }
  })

  test("takes organizations of letters, digits and inner dashes", () => {
    expect(isOrganization("acme-2")).toBe(true)
    for (const bad of [
      "",
      "-acme",
      "acme-",
      "ac.me",
      "ac me",
      "a".repeat(51),
    ]) {
      expect(isOrganization(bad)).toBe(false)
    }
  })

  test("takes the names Azure allows, never one az reads as a file", () => {
    for (const name of ["My Platform", "R&D", "web.app", "über"]) {
      expect(isAzureName(name)).toBe(true)
    }
    for (const bad of [
      "",
      "@etc",
      "-x",
      " x",
      ".x",
      "_x",
      "x.",
      "x ",
      "a/b",
      "a\\b",
      "a#b",
      "a\nb",
      "a".repeat(65),
    ]) {
      expect(isAzureName(bad)).toBe(false)
    }
  })

  test("encodes what isn't plain and decodes it back", () => {
    expect(encodeName("My Platform/ü")).toBe("My%20Platform%2F%C3%BC")
    expect(decodeName("My%20Platform")).toBe("My Platform")
    expect(decodeName("%E0%A4%A")).toBeUndefined()
  })
})

describe("readAzureRepo", () => {
  const repo = { organization: "acme", project: "My Platform", name: "web" }

  test.each<[string, string[]]>([
    ["dev.azure.com", ["acme", "My%20Platform", "_git", "web"]],
    ["dev.azure.com", ["acme", "My%20Platform", "_git", "web.git"]],
    ["acme.visualstudio.com", ["My%20Platform", "_git", "web"]],
    [
      "acme.visualstudio.com",
      ["DefaultCollection", "My%20Platform", "_git", "web"],
    ],
  ])("reads %s %j", (host, segments) => {
    expect(readAzureRepo(host, segments)?.repo).toEqual(repo)
  })

  test("takes a project named like its organization", () => {
    expect(
      readAzureRepo("acme.visualstudio.com", [
        "acme",
        "_git",
        "api",
        "pullrequest",
        "7",
      ])
    ).toEqual({
      repo: { organization: "acme", project: "acme", name: "api" },
      rest: ["pullrequest", "7"],
    })
    expect(
      readAzureRepo("acme.visualstudio.com", ["acme", "web", "_git", "api"])
        ?.repo
    ).toEqual({ organization: "acme", project: "web", name: "api" })
  })

  test("reads a project named like its repository, and what follows", () => {
    expect(
      readAzureRepo("dev.azure.com", [
        "acme",
        "_git",
        "web",
        "pullrequest",
        "7",
      ])
    ).toEqual({
      repo: { organization: "acme", project: "web", name: "web" },
      rest: ["pullrequest", "7"],
    })
  })

  test.each<string[]>([
    ["acme", "My%20Platform", "web"],
    ["ac.me", "p", "_git", "web"],
    ["acme", "%40etc", "_git", "web"],
    ["acme", "p", "_git", "a%2Fb"],
    ["acme", "p", "_git"],
  ])("refuses %j", (...segments) => {
    expect(readAzureRepo("dev.azure.com", segments)).toBeUndefined()
  })

  test("writes its page and its name", () => {
    expect(azureRepoUrl(repo)).toBe(
      "https://dev.azure.com/acme/My%20Platform/_git/web"
    )
    expect(azureFullName(repo)).toBe("acme/My Platform/web")
  })
})
