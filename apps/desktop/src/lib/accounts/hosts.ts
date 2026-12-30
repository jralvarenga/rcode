import type {
  AccountId,
  HostAccount,
  HostId,
} from "@/models/accounts/connection"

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
  /** This CLI prompts in the person’s terminal. */
  terminalSignIn?: string
  /** Whether rcode signs its CLI out. `az logout` would sign out of all of Azure. */
  canSignOut: boolean
}

/** Anything Settings → Accounts connects through its CLI. */
export type AccountHost = Omit<CodeHost, "id"> & { id: AccountId }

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
    canSignOut: true,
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
    canSignOut: true,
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
    canSignOut: true,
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
    canSignOut: true,
  },
  {
    id: "azure",
    name: "Azure DevOps",
    cli: "az",
    hostname: "dev.azure.com",
    docsUrl: "https://learn.microsoft.com/azure/devops/cli/?view=azure-devops",
    note: "Connected through the Azure CLI and its azure-devops extension. rcode never signs az out, since that signs you out of all of Azure: run az logout in a terminal for that.",
    signInHint:
      "Opens your browser to sign in to Azure. git uses its own sign-in, such as Git Credential Manager, to push and pull.",
    hasManyAccounts: false,
    canSignOut: false,
  },
  {
    id: "forgejo",
    name: "Forgejo / Gitea",
    cli: "gt",
    hostname: "codeberg.org",
    docsUrl: "https://gitea.com/gitea/cli",
    note: "Connect Codeberg, Forgejo or Gitea through the Gitea CLI.",
    signInHint: "Use your server’s full HTTPS address, including any subpath.",
    terminalSignIn: "gt auth login --host https://YOUR-SERVER",
    hasManyAccounts: false,
    canSignOut: true,
  },
  {
    id: "bitbucketDataCenter",
    name: "Bitbucket Data Center",
    cli: "bkt",
    hostname: "",
    docsUrl: "https://github.com/avivsinai/bitbucket-cli",
    note: "Connect each server with a Data Center context in bkt.",
    signInHint: "Sign in and create a context for the server in your terminal.",
    terminalSignIn: "bkt auth login https://YOUR-SERVER --kind dc --web-token",
    hasManyAccounts: false,
    canSignOut: true,
  },
]

/**
 * The hosts rcode creates repositories on. Azure DevOps keeps a repository in
 * a project, which rcode doesn't ask for yet.
 */
export const publishHosts: readonly CodeHost[] = codeHosts.filter(
  ({ id }) => id !== "azure"
)

/** Where keys can be read from, instead of saving them in rcode. */
export const onePassword: AccountHost = {
  id: "onepassword",
  name: "1Password",
  cli: "op",
  hostname: "1password.com",
  docsUrl: "https://developer.1password.com/docs/cli/app-integration/",
  note: "Use keys from your vaults in agents’ cards, messages and MCP servers. You pick the key by its reference, and never paste it.",
  signInHint:
    "In the 1Password app, open Settings → Developer and turn on “Integrate with 1Password CLI”.",
  hasManyAccounts: true,
  canSignOut: true,
}

/** Everything Settings → Accounts reads a status of. */
export const accountHosts: readonly AccountHost[] = [...codeHosts, onePassword]

/** An account's main label: its name, else its login, else where it lives. */
export function accountTitle({ name, login, hostname }: HostAccount): string {
  return name || login || hostname
}
