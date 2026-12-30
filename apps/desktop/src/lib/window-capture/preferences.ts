import { z } from "zod"
import { create } from "zustand"
import { persist } from "zustand/middleware"

const preferences = z.object({
  enabled: z.boolean(),
  includeText: z.boolean(),
  sound: z.boolean(),
  flash: z.boolean(),
  animate: z.boolean(),
})

const defaults = {
  enabled: false,
  includeText: false,
  sound: false,
  flash: false,
  animate: true,
}

export const useCapturePreferences = create<z.infer<typeof preferences>>()(
  persist(() => defaults, {
    name: "rcode-window-capture",
    merge: (saved) => ({
      ...defaults,
      ...preferences.partial().safeParse(saved).data,
    }),
  })
)
