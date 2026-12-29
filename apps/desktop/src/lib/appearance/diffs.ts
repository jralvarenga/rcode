/**
 * Styles for `@pierre/diffs`, whose own theme paints its background: with a
 * color theme, the page's background and text instead. With rcode's own, none,
 * so diffs look as they always have.
 */
export function diffThemeCSS(): string | undefined {
  const isThemed =
    document.documentElement.style.getPropertyValue("--background") !== ""
  if (!isThemed) return undefined
  return ":host{--diffs-light-bg:var(--background);--diffs-dark-bg:var(--background);--diffs-light:var(--foreground);--diffs-dark:var(--foreground)}"
}
