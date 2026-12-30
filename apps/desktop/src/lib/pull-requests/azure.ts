/**
 * Azure DevOps' names and links, read the same way as `cli/azure.rs` in Rust:
 * after T3 Code's `source-control-azure-devops` definition (MIT, see
 * THIRD_PARTY_NOTICES). Projects and repositories can have spaces, so links
 * carry them percent-encoded, and they're kept decoded.
 */

export interface AzureRepo {
  organization: string
  project: string
  name: string
}

/** dev.azure.com, its SSH host, or an older `<organization>.visualstudio.com`. */
export function isAzureHostname(hostname: string): boolean {
  return (
    hostname === "dev.azure.com" ||
    hostname === "ssh.dev.azure.com" ||
    hostname.endsWith(".visualstudio.com")
  )
}

/** Letters, digits and dashes, as dev.azure.com allows. */
export function isOrganization(text: string): boolean {
  return /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,48}[A-Za-z0-9])?$/.test(text)
}

const refused = /[\\/:*?"<>|#{}+=[\];,$\p{Cc}]/u

/**
 * A project's or repository's name, decoded: Azure's own rules, and never one
 * that starts with `@` (a file to `az`), `-`, a space, `.` or `_`.
 */
export function isAzureName(text: string): boolean {
  const length = [...text].length
  return (
    length >= 1 &&
    length <= 64 &&
    !/^[.\- @_]/.test(text) &&
    !/[. ]$/.test(text) &&
    !refused.test(text)
  )
}

/** One percent-decoded segment, or `undefined` when it isn't valid. */
export function decodeName(segment: string): string | undefined {
  try {
    return decodeURIComponent(segment)
  } catch {
    return undefined
  }
}

/** Everything but `A-Z a-z 0-9 - . _ ~`, as Rust's `encode` does. */
export function encodeName(text: string): string {
  return [...new TextEncoder().encode(text)]
    .map((byte) => {
      const char = String.fromCharCode(byte)
      return /[A-Za-z0-9\-._~]/.test(char)
        ? char
        : `%${byte.toString(16).toUpperCase().padStart(2, "0")}`
    })
    .join("")
}

/** `https://dev.azure.com/acme/My%20Platform/_git/web`. */
export function azureRepoUrl({ organization, project, name }: AzureRepo) {
  return `https://dev.azure.com/${organization}/${encodeName(project)}/_git/${encodeName(name)}`
}

/** `acme/My Platform/web`, as people read it. */
export function azureFullName({ organization, project, name }: AzureRepo) {
  return `${organization}/${project}/${name}`
}

/**
 * A repository from a link's host and path segments, with what follows its
 * name: `{org}/{project}/_git/{name}` on dev.azure.com, the older
 * `{org}.visualstudio.com` forms, and `org/_git/name` for a project named
 * like its repository.
 */
export function readAzureRepo(
  hostname: string,
  segments: readonly string[]
): { repo: AzureRepo; rest: readonly string[] } | undefined {
  let organization: string | undefined
  let parts: readonly string[]
  if (hostname === "dev.azure.com") {
    organization = segments[0]
    parts = segments.slice(1)
  } else {
    organization = hostname.match(/^([^.]+)\.visualstudio\.com$/)?.[1]
    if (!organization) return undefined
    const [first = ""] = segments
    const isDefault = first.toLowerCase() === "defaultcollection"
    // Before `_git` right away, the organization's name is a project's.
    const isCollection =
      segments[2] === "_git"
        ? isDefault || first.toLowerCase() === organization.toLowerCase()
        : isDefault && segments[1] === "_git"
    parts = isCollection ? segments.slice(1) : segments
  }
  let project: string | undefined
  if (parts[0] === "_git") {
    project = parts[1]
    parts = parts.slice(1)
  } else if (parts[1] === "_git") {
    project = parts[0]
    parts = parts.slice(2)
  } else {
    return undefined
  }
  const [rawName, ...rest] = parts
  const decoded = [organization, project, rawName?.replace(/\.git$/, "")].map(
    (part) => (part === undefined ? undefined : decodeName(part))
  )
  const [org, proj, name] = decoded
  if (
    !org ||
    !proj ||
    !name ||
    !isOrganization(org) ||
    !isAzureName(proj) ||
    !isAzureName(name)
  ) {
    return undefined
  }
  return { repo: { organization: org, project: proj, name }, rest }
}
