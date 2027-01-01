# landing

rcode's landing page: a static [Astro](https://docs.astro.build) site with React, Tailwind v4 and the shared shadcn components of `@repo/ui`.

Run from the repo root:

```bash
bun run --cwd apps/landing dev       # http://localhost:4321
bun run --cwd apps/landing build     # type-check + static build in dist/
bun run --cwd apps/landing test      # unit tests
bun run --cwd apps/landing preview   # serves dist/
bunx shadcn@latest add <component> -c apps/landing   # adds to packages/ui
```

## Downloads

The download buttons ask GitHub for the latest published release when the page opens, and link to its `_aarch64.dmg`, since rcode only runs on Apple Silicon Macs. While there is no release, the latest one has no macOS app, or GitHub doesn't answer, they open the releases page. A new release needs no change or deploy here.

## Using components

Components render to static HTML by default. For a link that looks like a button, use `buttonVariants`, which needs no JavaScript.

A component that reacts to the person needs a [client directive](https://docs.astro.build/en/reference/directives-reference/#client-directives). Compound components (dialog, tabs, select) share React context, so write them together in one `.tsx` file in `src/components` and hydrate that file:

```astro
---
import { Faq } from "@/components/faq"
---

<Faq client:visible />
```
