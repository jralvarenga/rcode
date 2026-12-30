/** Takes the place of the toasts, which nobody would see: the server's log
 * keeps them. */
function say(title: unknown, options?: { description?: unknown }): void {
  const words = [title, options?.description]
  console.error(words.filter((part) => typeof part === "string").join(" "))
}

export const toast = {
  error: say,
  warning: say,
  success: () => undefined,
  dismiss: () => undefined,
}
