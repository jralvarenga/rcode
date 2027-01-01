## Development

The hero runs a build of the desktop app from `public/demo`, which git ignores. Without it the hero is an empty box, so build it first and again after changing the desktop app. From the repo root:

```bash
bun run --cwd apps/landing demo                     # builds the demo
bun run --cwd apps/landing astro dev --background   # then the dev server
```

`bun run --cwd apps/landing dev` does both in the foreground. Manage the background server with `astro dev stop`, `astro dev status`, and `astro dev logs`. See the [README](README.md) for the other commands and how to use components.

## Documentation

Full documentation: https://docs.astro.build

Consult these guides before working on related tasks:

- [Adding pages, dynamic routes, or middleware](https://docs.astro.build/en/guides/routing/)
- [Working with Astro components](https://docs.astro.build/en/basics/astro-components/)
- [Using React, Vue, Svelte, or other framework components](https://docs.astro.build/en/guides/framework-components/)
- [Adding or managing content](https://docs.astro.build/en/guides/content-collections/)
- [Adding styles or using Tailwind](https://docs.astro.build/en/guides/styling/)
- [Supporting multiple languages](https://docs.astro.build/en/guides/internationalization/)
