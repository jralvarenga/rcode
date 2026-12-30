import { brandPaths } from "@/lib/projects/brands"
import type { McpServer } from "@/models/mcp"

/**
 * Marks of what people connect most, as 24×24 paths. The ones that aren't a
 * project's brand too are from Simple Icons 16.41.0 (CC0-1.0).
 */
const paths = {
  atlassian:
    "M7.12 11.084a.683.683 0 00-1.16.126L.075 22.974a.703.703 0 00.63 1.018h8.19a.678.678 0 00.63-.39c1.767-3.65.696-9.203-2.406-12.52zM11.434.386a15.515 15.515 0 00-.906 15.317l3.95 7.9a.703.703 0 00.628.388h8.19a.703.703 0 00.63-1.017L12.63.38a.664.664 0 00-1.196.006z",
  jira: "M11.571 11.513H0a5.218 5.218 0 0 0 5.232 5.215h2.13v2.057A5.215 5.215 0 0 0 12.575 24V12.518a1.005 1.005 0 0 0-1.005-1.005zm5.723-5.756H5.736a5.215 5.215 0 0 0 5.215 5.214h2.129v2.058a5.218 5.218 0 0 0 5.215 5.214V6.758a1.001 1.001 0 0 0-1.001-1.001zM23.013 0H11.455a5.215 5.215 0 0 0 5.215 5.215h2.129v2.057A5.215 5.215 0 0 0 24 12.483V1.005A1.001 1.001 0 0 0 23.013 0Z",
  linear:
    "M2.886 4.18A11.982 11.982 0 0 1 11.99 0C18.624 0 24 5.376 24 12.009c0 3.64-1.62 6.903-4.18 9.105L2.887 4.18ZM1.817 5.626l16.556 16.556c-.524.33-1.075.62-1.65.866L.951 7.277c.247-.575.537-1.126.866-1.65ZM.322 9.163l14.515 14.515c-.71.172-1.443.282-2.195.322L0 11.358a12 12 0 0 1 .322-2.195Zm-.17 4.862 9.823 9.824a12.02 12.02 0 0 1-9.824-9.824Z",
  sentry:
    "M13.91 2.505c-.873-1.448-2.972-1.448-3.844 0L6.904 7.92a15.478 15.478 0 0 1 8.53 12.811h-2.221A13.301 13.301 0 0 0 5.784 9.814l-2.926 5.06a7.65 7.65 0 0 1 4.435 5.848H2.194a.365.365 0 0 1-.298-.534l1.413-2.402a5.16 5.16 0 0 0-1.614-.913L.296 19.275a2.182 2.182 0 0 0 .812 2.999 2.24 2.24 0 0 0 1.086.288h6.983a9.322 9.322 0 0 0-3.845-8.318l1.11-1.922a11.47 11.47 0 0 1 4.95 10.24h5.915a17.242 17.242 0 0 0-7.885-15.28l2.244-3.845a.37.37 0 0 1 .504-.13c.255.14 9.75 16.708 9.928 16.9a.365.365 0 0 1-.327.543h-2.287c.029.612.029 1.223 0 1.831h2.297a2.206 2.206 0 0 0 1.922-3.31z",
  stripe:
    "M13.976 9.15c-2.172-.806-3.356-1.426-3.356-2.409 0-.831.683-1.305 1.901-1.305 2.227 0 4.515.858 6.09 1.631l.89-5.494C18.252.975 15.697 0 12.165 0 9.667 0 7.589.654 6.104 1.872 4.56 3.147 3.757 4.992 3.757 7.218c0 4.039 2.467 5.76 6.476 7.219 2.585.92 3.445 1.574 3.445 2.583 0 .98-.84 1.545-2.354 1.545-1.875 0-4.965-.921-6.99-2.109l-.9 5.555C5.175 22.99 8.385 24 11.714 24c2.641 0 4.843-.624 6.328-1.813 1.664-1.305 2.525-3.236 2.525-5.732 0-4.128-2.524-5.851-6.594-7.305h.003z",
  cloudflare: brandPaths.cloudflare.path,
  docker: brandPaths.docker.path,
  figma: brandPaths.figma.path,
  github: brandPaths.github.path,
  notion: brandPaths.notion.path,
  postgresql: brandPaths.postgresql.path,
  supabase: brandPaths.supabase.path,
  vercel: brandPaths.vercel.path,
}

type MarkId = keyof typeof paths

const words: Record<string, MarkId> = {
  atlassian: "atlassian",
  cloudflare: "cloudflare",
  confluence: "atlassian",
  docker: "docker",
  figma: "figma",
  github: "github",
  githubcopilot: "github",
  jira: "jira",
  linear: "linear",
  notion: "notion",
  postgres: "postgresql",
  postgresql: "postgresql",
  sentry: "sentry",
  stripe: "stripe",
  supabase: "supabase",
  vercel: "vercel",
}

type Named = {
  name: string
  server: McpServer | null
  /** Where its CLI says it is, when its address isn't known. */
  host?: string | null
}

type ServerIcon = {
  /** The bundled mark that fits it. */
  mark?: string
  /** The site that can have its icon. Never the rest of its address. */
  site?: string
}

function findMark(text: string): MarkId | undefined {
  for (const word of text.toLowerCase().split(/[^a-z0-9]+/)) {
    if (Object.hasOwn(words, word)) return words[word]
  }
}

/** Whether an argument can name a package, and isn't an option or a path. */
function isPackage(argument: string): boolean {
  return !/^[-/~.]|:\/\/|[=\\]/.test(argument)
}

/**
 * Finds what can stand for a server. A site's icon is the better one, except
 * for GitHub, whose server's site has none, and Jira, which shows Atlassian's.
 */
export function findIcon({ name, server, host }: Named): ServerIcon {
  if (server?.type === "stdio") {
    const mark =
      findMark(name) ??
      findMark(server.args.filter(isPackage).join(" ")) ??
      findMark(server.command.split(/[\\/]/).at(-1) ?? "")
    return { mark: mark && paths[mark] }
  }
  const address = server?.url ?? (host ? `https://${host}` : "")
  const url = URL.canParse(address) ? new URL(address) : undefined
  const mark = findMark(name) ?? findMark(url?.hostname ?? "")
  const isBundled = mark === "github" || mark === "jira"
  return {
    mark: mark && paths[mark],
    site: isBundled ? undefined : url?.origin,
  }
}
