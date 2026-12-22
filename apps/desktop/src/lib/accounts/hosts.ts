import type { HostAccount, HostId } from "@/models/accounts/connection"

export type CodeHost = {
  id: HostId
  name: string
  /** The command rcode runs for this host. */
  cli: string
  /** Where the sign-in button signs in. */
  hostname: string
  docsUrl: string
  /** Something worth knowing about the host or its CLI. */
  note: string
  /** What signing in involves. */
  signInHint: string
  /** Whether its CLI keeps several accounts and switches between them. */
  hasManyAccounts: boolean
}

/** Every code host rcode connects to, in the order Settings lists them. */
export const codeHosts: readonly CodeHost[] = [
  {
    id: "github",
    name: "GitHub",
    cli: "gh",
    hostname: "github.com",
    docsUrl: "https://cli.github.com/manual/",
    note: "Connected through gh, GitHub’s own CLI.",
    signInHint: "You get a one-time code to enter on github.com.",
    hasManyAccounts: true,
  },
  {
    id: "origin",
    name: "Origin",
    cli: "origin",
    hostname: "origin.cursor.com",
    docsUrl: "https://docs.grok.com/build/agents-window/origin",
    note: "Cursor’s git host, now part of Grok Build.",
    signInHint:
      "Opens your browser, and lets git push to and pull from Origin.",
    hasManyAccounts: false,
  },
  {
    id: "gitlab",
    name: "GitLab",
    cli: "glab",
    hostname: "gitlab.com",
    docsUrl: "https://docs.gitlab.com/cli/",
    note: "Self-managed instances you add with glab show up here too.",
    signInHint: "Opens gitlab.com in your browser.",
    hasManyAccounts: false,
  },
  {
    id: "bitbucket",
    name: "Bitbucket",
    cli: "bkt",
    hostname: "bitbucket.org",
    docsUrl: "https://github.com/avivsinai/bitbucket-cli",
    note: "Atlassian has no CLI for Bitbucket, so rcode uses bkt, a community one.",
    signInHint: "Opens bitbucket.org in your browser.",
    hasManyAccounts: false,
  },
]

/** An account's main label: its name, else its login, else where it lives. */
export function accountTitle({ name, login, hostname }: HostAccount): string {
  return name || login || hostname
}
