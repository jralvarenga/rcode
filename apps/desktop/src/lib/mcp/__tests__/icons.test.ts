import { describe, expect, test } from "bun:test"

import { findIcon } from "@/lib/mcp/icons"
import { brandPaths } from "@/lib/projects/brands"
import type { McpServer } from "@/models/mcp"

const http = (url: string): McpServer => ({
  type: "http",
  url,
  headers: [],
  oauth: null,
})
const command = (...args: string[]): McpServer => ({
  type: "stdio",
  command: "npx",
  args,
  env: [],
})
const github = brandPaths.github.path

describe("findIcon", () => {
  test("asks the site of an address, without the rest of it", () => {
    const { site } = findIcon({
      name: "notes",
      server: http("https://mcp.example.com:8443/mcp?key=hunter2"),
    })
    expect(site).toBe("https://mcp.example.com:8443")
  })

  test("asks the host a CLI lists", () => {
    const icon = findIcon({
      name: "claude.ai Figma",
      server: null,
      host: "mcp.figma.com",
    })
    expect(icon).toEqual({
      mark: brandPaths.figma.path,
      site: "https://mcp.figma.com",
    })
  })

  test("shows GitHub’s and Jira’s own marks instead of asking", () => {
    const server = http("https://api.githubcopilot.com/mcp/")
    expect(findIcon({ name: "code", server })).toEqual({
      mark: github,
      site: undefined,
    })
    const jira = findIcon({
      name: "jira",
      server: http("https://mcp.atlassian.com/v1/mcp"),
    })
    expect(jira.mark).toBeString()
    expect(jira.site).toBeUndefined()
  })

  test("finds a command’s mark in its name or its package", () => {
    const server = command("-y", "@modelcontextprotocol/server-github")
    expect(findIcon({ name: "code", server }).mark).toBe(github)
    expect(findIcon({ name: "GitHub", server: command() }).mark).toBe(github)
  })

  test("ignores a command’s paths, options and addresses", () => {
    const server = command(
      "server-filesystem",
      "/Users/me/github",
      "--github",
      "KEY=github",
      "https://github.com/me/notes"
    )
    expect(findIcon({ name: "files", server })).toEqual({ mark: undefined })
  })

  test("finds nothing for what it doesn’t know", () => {
    expect(findIcon({ name: "constructor", server: null })).toEqual({
      mark: undefined,
      site: undefined,
    })
  })
})
