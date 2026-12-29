import { codeHosts } from "@/lib/accounts/hosts"
import type { HostId } from "@/models/accounts/connection"

type RepositoryPlace = {
  /** `owner/name`, or whatever path the host uses. */
  name: string
  hostname: string
  /** The host, when rcode knows it. */
  host: HostId | undefined
  /** Its page in the browser. */
  page: string
}

/** Says where the address git uses for a repository points to. */
export function describeRepository(url: string): RepositoryPlace {
  // The short ssh form isn't a URL: `git@host:owner/repo.git`.
  const short = /^[^@/]+@([^:/]+):(.+)$/.exec(url)
  const parsed = short ? undefined : new URL(url)
  const hostname = short?.[1] ?? parsed?.hostname ?? ""
  const path = short?.[2] ?? parsed?.pathname ?? ""
  const name = path.replace(/^\/+|\/+$/g, "").replace(/\.git$/, "")
  return {
    name,
    hostname,
    host: codeHosts.find((host) => host.hostname === hostname)?.id,
    page: `https://${hostname}/${name}`,
  }
}
