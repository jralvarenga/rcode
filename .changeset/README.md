# Changesets

Every pull request into `main` adds a file here that says what changed. A release turns them into [the changelog](../apps/desktop/CHANGELOG.md) and the next version.

```bash
bunx changeset           # asks which package changed and how much
bunx changeset --empty   # for a change nobody using rcode would notice
```

Name `desktop` for rcode itself and `landing` for the landing page. Before a release, `bun run version` uses them up.
