// Writes the JSON Schema of rcode.json for editors (FR-PR-6).
import { projectFileJsonSchema } from "../src/lib/projects/project-file-schema"

const path = new URL("../../../schemas/rcode.schema.json", import.meta.url)
await Bun.write(path, projectFileJsonSchema())
console.log(`Wrote ${path.pathname}`)
