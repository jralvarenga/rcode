import { expect, test } from "bun:test"

import { readTemplates } from "@/lib/issues/forms"
import type { IssueTemplateSource } from "@/models/issue"

const source = (body: string): IssueTemplateSource => ({
  id: "bug.yml",
  name: "bug",
  about: "",
  title: "",
  body,
  format: "form",
  labels: [],
  url: null,
})

test("a form turns into Markdown with a heading for each field", () => {
  const [form] = readTemplates([
    source(`
name: Bug report
description: Something broke
title: "[Bug]: "
labels: bug, triage
body:
  - type: markdown
    attributes: { value: Thanks for writing. }
  - type: textarea
    id: what
    attributes:
      label: What happened?
      description: The more, the better.
      placeholder: |
        First
        Then
    validations: { required: true }
  - type: dropdown
    attributes:
      label: Version
      options: [1.0, 2.1, null]
  - type: checkboxes
    attributes:
      label: Terms
      options:
        - label: I searched first
          required: true
`),
  ])
  expect(form).toMatchObject({
    id: "bug.yml",
    name: "Bug report",
    title: "[Bug]: ",
    labels: ["bug", "triage"],
  })
  expect(form?.body).toBe(
    [
      "Thanks for writing.",
      "### What happened? (required)",
      "The more, the better.",
      "> First\n> Then",
      "### Version",
      "Keep one:",
      "- 1\n- 2.1",
      "### Terms",
      "- [ ] I searched first (required)",
    ].join("\n\n")
  )
})

test("a broken form is left out, and a Markdown template stays as it is", () => {
  const written = { ...source("### Steps"), format: "markdown" as const }
  const found = readTemplates([
    source("name: [unclosed"),
    source("description: no name or body"),
    written,
  ])
  expect(found.map(({ body }) => body)).toEqual(["### Steps"])
})
