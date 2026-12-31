const secrets =
  /-----BEGIN |\bbearer\s+|\b(?:password|passwd|secret|token|credential|api[ _-]?key|authorization|private[ _-]?key)\s*[:=]|(?<![\w.])\.env\b|\beyJ[\w-]+\.|\b(?:gh[pousr]_|github_pat_|sk-|AKIA|ASIA|xox[baprs]-)\w+|[a-z0-9+/=_-]{28,}|:\/\/[^\s/]+@/gi

/** Replaces secret-like spans and keeps the rest of the text. */
export function redactSecrets(text: string): string {
  return text.replace(secrets, "[redacted]")
}
