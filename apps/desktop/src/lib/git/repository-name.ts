/** A repository's first name, from its folder: `/code/My app` → `My-app`. */
export function repositoryName(root: string): string {
  const folder = root.split(/[\\/]/).filter(Boolean).at(-1) ?? ""
  return folder
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .replace(/[^A-Za-z0-9._-]+/g, "-")
    .replace(/^[-.]+|[-.]+$/g, "")
}
