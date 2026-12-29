// The guest page's content policy allows no `eval`, which zod tries before it
// reads anything. Imported first, so it's set before any schema is made.
import { z } from "zod"

z.config({ jitless: true })
