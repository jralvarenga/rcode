// Where a workflow's webhook can be called, after T3 Code's webhook addresses
// (MIT): through T3 Connect from anywhere, else on remote access's own port.
import type { ConnectStatus, RemoteStatus } from "@/models/remote"

/** Where requests to webhooks get in, and from where. */
export type HookOrigin =
  | { kind: "relay"; base: string }
  | { kind: "tailscale" | "local"; base: string }
  | { kind: "none" }

/** Stands for the token where the address is shown. */
export const HIDDEN_TOKEN = "••••••••"

/**
 * T3 Connect when it has a tunnel, else the listener of remote access, its
 * Tailscale address first.
 */
export function hookOrigin(
  connect: Pick<ConnectStatus, "hookBase"> | undefined,
  remote: Pick<RemoteStatus, "isRunning" | "port" | "addresses"> | undefined
): HookOrigin {
  if (connect?.hookBase) return { kind: "relay", base: connect.hookBase }
  if (!remote?.isRunning) return { kind: "none" }
  const found =
    remote.addresses.find(({ kind }) => kind === "tailscale") ??
    remote.addresses[0]
  if (!found) return { kind: "none" }
  const host = found.address.includes(":")
    ? `[${found.address}]`
    : found.address
  return {
    kind: found.kind,
    base: `http://${host}:${remote.port}/api/hooks`,
  }
}

/** A webhook's address, or nothing while nothing reaches this computer. */
export function hookAddress(
  origin: HookOrigin,
  hookId: string,
  token: string
): string | undefined {
  if (origin.kind === "none") return undefined
  return `${origin.base}/${encodeURIComponent(hookId)}/${token}`
}

/** Where an address works, in words. */
export function describeReach(origin: HookOrigin): string {
  switch (origin.kind) {
    case "relay":
      return "Works from anywhere, through T3 Connect."
    case "tailscale":
      return "Works from devices on your Tailscale network. Turn on T3 Connect for an address that works from anywhere."
    case "local":
      return "Works only on your local network, unencrypted. Turn on T3 Connect for an address that works from anywhere."
    case "none":
      return "Turn on T3 Connect or remote access to give webhooks an address."
  }
}
