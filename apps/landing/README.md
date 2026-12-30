# landing

rcode's landing page: a static [Astro](https://docs.astro.build) site with React, Tailwind v4 and the shared shadcn components of `@repo/ui`.

Run from the repo root:

```bash
bun run --cwd apps/landing dev       # http://localhost:4321
bun run --cwd apps/landing build     # type-check + static build in dist/
bun run --cwd apps/landing preview   # serves dist/
bunx shadcn@latest add <component> -c apps/landing   # adds to packages/ui
```

## Using components

Components render to static HTML by default. For a link that looks like a button, use `buttonVariants`, which needs no JavaScript.

A component that reacts to the person needs a [client directive](https://docs.astro.build/en/reference/directives-reference/#client-directives). Compound components (dialog, tabs, select) share React context, so write them together in one `.tsx` file in `src/components` and hydrate that file:

```astro
---
import { Faq } from "@/components/faq"
---

<Faq client:visible />
```
