import { z } from "zod"

import { projectFileSchema } from "@/models/project-file"

/**
 * The JSON Schema editors use for `rcode.json`, from the same zod schema rcode
 * reads it with. `bun run schema` writes it to `schemas/rcode.schema.json`.
 */
export function projectFileJsonSchema(): string {
  const schema = z.toJSONSchema(projectFileSchema, {
    io: "input",
    target: "draft-7",
  })
  return `${JSON.stringify({ ...schema, title: "rcode.json" }, null, 2)}\n`
}
