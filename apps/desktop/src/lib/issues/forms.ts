import { parse } from "yaml"
import { z } from "zod"

import type { IssueTemplate, IssueTemplateSource } from "@/models/issue"

// GitHub's issue forms as Markdown, after T3 Code's reader. rcode writes an
// issue as one text, so each field turns into a heading with what it asks.

const scalar = z.union([z.string(), z.number(), z.boolean()]).transform(String)
/** GitHub takes a list, or names with commas between them. */
const names = z
  .union([scalar, z.array(scalar.nullable())])
  .transform((value) =>
    (typeof value === "string" ? value.split(",") : value)
      .map((name) => name?.trim() ?? "")
      .filter(Boolean)
  )
const option = z.union([
  scalar.transform((label) => ({ label, required: false })),
  z.object({ label: scalar, required: z.boolean().nullish() }),
])
const fieldSchema = z.object({
  type: z.string(),
  id: scalar.nullish(),
  attributes: z
    .object({
      label: scalar.nullish(),
      description: scalar.nullish(),
      value: scalar.nullish(),
      placeholder: scalar.nullish(),
      multiple: z.boolean().nullish(),
      options: z.array(option.nullable()).nullish(),
    })
    .nullish(),
  validations: z.object({ required: z.boolean().nullish() }).nullish(),
})
const formSchema = z.object({
  name: scalar,
  description: scalar.nullish(),
  title: scalar.nullish(),
  labels: names.nullish(),
  body: z.array(fieldSchema),
})

type Field = z.infer<typeof fieldSchema>

function writeField({ type, id, attributes, validations }: Field): string {
  if (type === "markdown") return attributes?.value?.trim() ?? ""
  const isRequired = validations?.required ? " (required)" : ""
  const options = (attributes?.options ?? []).filter((one) => one !== null)
  const list = options.map(({ label, required }) =>
    type === "checkboxes"
      ? `- [ ] ${label}${required ? " (required)" : ""}`
      : `- ${label}`
  )
  const hint = attributes?.placeholder?.trim().replaceAll("\n", "\n> ")
  return [
    `### ${attributes?.label ?? id ?? type}${isRequired}`,
    attributes?.description?.trim(),
    type === "dropdown" &&
      (attributes?.multiple ? "Keep one or more:" : "Keep one:"),
    list.join("\n"),
    hint && `> ${hint}`,
    attributes?.value?.trim(),
  ]
    .filter(Boolean)
    .join("\n\n")
}

/** Reads a form, or nothing when GitHub wouldn't take it either. */
function readForm(source: IssueTemplateSource): IssueTemplate | undefined {
  let written: unknown
  try {
    written = parse(source.body, { uniqueKeys: false })
  } catch {
    return undefined
  }
  const form = formSchema.safeParse(written).data
  if (!form) return undefined
  return {
    id: source.id,
    name: form.name,
    about: form.description ?? "",
    title: form.title ?? "",
    body: form.body.map(writeField).filter(Boolean).join("\n\n"),
    labels: form.labels ?? [],
    url: null,
  }
}

/** The templates of a place, forms included, ready to write from. */
export function readTemplates(sources: IssueTemplateSource[]): IssueTemplate[] {
  return sources.flatMap(({ format, ...source }) =>
    format === "form" ? (readForm({ format, ...source }) ?? []) : source
  )
}
