import { expect, test } from "bun:test"

import { redactSecrets } from "@/lib/secrets/redact"

test("redacts secret-like spans and keeps the rest", () => {
  const text = redactSecrets(
    "Edited apps/desktop/src/components/settings/storage-page.tsx with token=abc"
  )
  expect(text).toContain("Edited")
  expect(text).toContain("[redacted]")
  expect(text).not.toContain("token=")
})
