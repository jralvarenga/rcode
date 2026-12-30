import { contextFor } from "@/lib/accounts/self-hosted"
import { readPullRequestUrl } from "@/lib/chat/pull-request-links"
import type { HostId } from "@/models/accounts/connection"

/** What each code host calls a pull request, and how it numbers them. */
type HostWords = {
  name: string
  /** The command its agents and rcode read it with. */
  cli: string
  /** `merge request` on GitLab, `pull request` elsewhere. */
  term: string
  /** `MR` on GitLab, `PR` elsewhere. */
  short: "PR" | "MR"
  /** What goes before its numbers. */
  mark: "#" | "!"
}

const words: Record<HostId, HostWords> = {
  github: {
    name: "GitHub",
    cli: "gh",
    term: "pull request",
    short: "PR",
    mark: "#",
  },
  gitlab: {
    name: "GitLab",
    cli: "glab",
    term: "merge request",
    short: "MR",
    mark: "!",
  },
  bitbucket: {
    name: "Bitbucket",
    cli: "bkt",
    term: "pull request",
    short: "PR",
    mark: "#",
  },
  forgejo: {
    name: "Forgejo / Gitea",
    cli: "gt",
    term: "pull request",
    short: "PR",
    mark: "#",
  },
  bitbucketDataCenter: {
    name: "Bitbucket Data Center",
    cli: "bkt",
    term: "pull request",
    short: "PR",
    mark: "#",
  },
  origin: {
    name: "Origin",
    cli: "origin",
    term: "pull request",
    short: "PR",
    mark: "#",
  },
  azure: {
    name: "Azure DevOps",
    cli: "az",
    term: "pull request",
    short: "PR",
    mark: "!",
  },
}

/**
 * Host names, terms and numbers, in one place so every text says the right
 * ones. A host rcode doesn't know reads as GitHub's.
 */
export function hostWords(host: HostId | undefined): HostWords {
  return words[host ?? "github"]
}

/** The host's name, as people write it: `GitLab`. */
export function hostName(host: HostId | undefined): string {
  return hostWords(host).name
}

/** What the host calls one: `merge request` on GitLab. */
export function pullRequestTerm(host: HostId | undefined): string {
  return hostWords(host).term
}

/** The same, starting a sentence: `Merge request`. */
export function sentenceTerm(host: HostId | undefined): string {
  const term = pullRequestTerm(host)
  return term.charAt(0).toUpperCase() + term.slice(1)
}

/** Its number as the host writes it: `!12` on GitLab, `#12` elsewhere. */
export function formatNumber(host: HostId | undefined, number: number): string {
  return `${hostWords(host).mark}${number}`
}

/** `Open on GitLab`. */
export function openOnHost(host: HostId | undefined): string {
  return `Open on ${hostName(host)}`
}

/** The host of a pull request, from its link. */
export function hostOf(url: string): HostId | undefined {
  return readPullRequestUrl(url)?.host
}

/** `Merge request !12`, from its link and number. */
export function pullRequestTitle(url: string, number: number): string {
  const host = hostOf(url)
  return `${sentenceTerm(host)} ${formatNumber(host, number)}`
}

/** The commands an agent reads a pull request with, in its host's CLI. */
export interface HostCommands {
  view: string
  diff: string
  checks: string
  /** Where its open review comments are, as Markdown. */
  comments: string
}

/**
 * How an agent reads a pull request with its host's own CLI. Every command
 * only reads.
 */
export function hostCommands(pr: {
  url: string
  number: number
  headRef: string
}): HostCommands {
  const address = readPullRequestUrl(pr.url)
  const host = address?.host ?? "github"
  const repository = address?.repository ?? ""
  const n = pr.number
  if (host === "gitlab") {
    // glab takes a self-managed instance's projects by their link.
    const repo =
      address?.hostname === "gitlab.com"
        ? repository
        : `https://${address?.hostname}/${repository}`
    return {
      view: `glab mr view ${n} --repo ${repo}`,
      diff: `glab mr diff ${n} --repo ${repo}`,
      checks: `glab ci status --branch ${quote(pr.headRef)} --repo ${repo}`,
      comments: `\`glab mr view ${n} --unresolved --repo ${repo}\``,
    }
  }
  if (host === "bitbucket") {
    const [workspace, slug] = repository.split("/")
    const repo = `--workspace ${workspace} --repo ${slug}`
    return {
      view: `bkt pr view ${n} ${repo}`,
      diff: `bkt pr diff ${n} ${repo}`,
      checks: `bkt pr checks ${n} ${repo}`,
      comments: `\`bkt pr comments ${n} --state unresolved ${repo}\``,
    }
  }
  if (host === "forgejo" && address) {
    const base = address.server
    const api = `gt api --host ${quote(base ?? "")}`
    const repo = `${base}/api/v1/repos/${repository}`
    const pull = `${repo}/pulls/${n}`
    return {
      view: `${api} ${quote(pull)}`,
      diff: `${api} ${quote(`${pull}.diff`)}`,
      checks: `${api} ${quote(`${repo}/commits/${encodeURIComponent(pr.headRef)}/status`)}`,
      comments: `\`${api} ${quote(`${pull}/reviews`)}\` and \`${api} ${quote(`${repo}/issues/${n}/comments`)}\``,
    }
  }
  if (host === "bitbucketDataCenter") {
    const [project, slug] = repository.split("/")
    // bkt picks the active context without one, which may be another server's.
    const context = contextFor(address?.server)
    const repo = `--project ${quote(project ?? "")} --repo ${quote(slug ?? "")}${context ? ` --context ${quote(context)}` : ""}`
    return {
      view: `bkt pr view ${n} ${repo}`,
      diff: `bkt pr diff ${n} ${repo}`,
      checks: `bkt pr checks ${n} ${repo}`,
      comments: `\`bkt pr comments ${n} ${repo}\``,
    }
  }
  if (host === "azure") {
    // Its numbers are the organization's, so `--id` alone finds one.
    const organization = `--organization https://dev.azure.com/${repository.split("/")[0]}`
    const id = `--id ${n} ${organization} --detect false`
    return {
      view: `az repos pr show ${id}`,
      // Azure keeps no patch: the branch against the one it merges into.
      diff: `git fetch origin && git diff origin/$(az repos pr show ${id} --query targetRefName -o tsv | sed 's#^refs/heads/##')...origin/${quote(pr.headRef)}`,
      checks: `az repos pr policy list ${id}`,
      comments: `\`az devops invoke --area git --resource pullRequestThreads ${organization} --route-parameters project=<project> repositoryId=<repository> pullRequestId=${n}\` (the ids are in \`az repos pr show\`)`,
    }
  }
  if (host === "origin") {
    return {
      view: `origin pr view ${n} --repo ${repository}`,
      diff: `origin pr diff ${n} --repo ${repository}`,
      checks: `origin pr checks ${n} --repo ${repository}`,
      comments: `\`origin pr view ${n} --comments --repo ${repository}\``,
    }
  }
  return {
    view: `gh pr view ${n} --repo ${repository}`,
    diff: `gh pr diff ${n} --repo ${repository}`,
    checks: `gh pr checks ${n} --repo ${repository}`,
    comments: "`gh api graphql` (`reviewThreads`)",
  }
}

/** A branch as one word of a shell, since its name can hold `;` or `$(`. */
function quote(branch: string): string {
  return `'${branch.replaceAll("'", "'\\''")}'`
}

/** A short name for a pull request until its title is read: `cli !12`. */
export function shortName(url: string): string {
  const address = readPullRequestUrl(url)
  if (!address) return "Pull request"
  const name = address.repository.split("/").at(-1)
  return `${name} ${formatNumber(address.host, address.number)}`
}
