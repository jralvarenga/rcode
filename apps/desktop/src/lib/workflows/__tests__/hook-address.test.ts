import { expect, test } from "bun:test"

import {
  describeReach,
  HIDDEN_TOKEN,
  hookAddress,
  hookOrigin,
} from "@/lib/workflows/hook-address"

const remote = {
  isRunning: true,
  port: 3783,
  addresses: [
    { kind: "local" as const, address: "192.168.1.9" },
    { kind: "tailscale" as const, address: "100.64.0.2" },
  ],
}

test("T3 Connect's relay comes first, then Tailscale, then the local network", () => {
  const relay = hookOrigin(
    { hookBase: "https://relay.test/v1/hooks/k" },
    remote
  )
  expect(hookAddress(relay, "wf-w.deploy", "t0k")).toBe(
    "https://relay.test/v1/hooks/k/wf-w.deploy/t0k"
  )
  const tailscale = hookOrigin({ hookBase: null }, remote)
  expect(hookAddress(tailscale, "wf-w.deploy", HIDDEN_TOKEN)).toBe(
    `http://100.64.0.2:3783/api/hooks/wf-w.deploy/${HIDDEN_TOKEN}`
  )
  expect(describeReach(tailscale)).toContain("Tailscale")
  const local = hookOrigin(undefined, {
    ...remote,
    addresses: [remote.addresses[0] ?? { kind: "local", address: "" }],
  })
  expect(local).toEqual({
    kind: "local",
    base: "http://192.168.1.9:3783/api/hooks",
  })
  expect(describeReach(local)).toContain("local network")
})

test("without either there is no address, and it says what to turn on", () => {
  const none = hookOrigin({ hookBase: null }, { ...remote, isRunning: false })
  expect(hookAddress(none, "wf-w.deploy", "t")).toBeUndefined()
  expect(describeReach(none)).toContain("T3 Connect or remote access")
})
