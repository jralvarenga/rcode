import { resolve } from "node:path"
import { defineConfig } from "vite"

const source = resolve(import.meta.dirname, "src")

/** Bundles the chats' code into one file that runs without a window. */
export default defineConfig({
  resolve: {
    alias: {
      "@repo/ui/components/toast": resolve(source, "engine/toast.ts"),
      "@": source,
    },
  },
  publicDir: false,
  ssr: { noExternal: true },
  build: {
    ssr: resolve(source, "engine/main.ts"),
    outDir: "dist-engine",
    emptyOutDir: true,
    rolldownOptions: {
      output: { codeSplitting: false, entryFileNames: "engine.js" },
    },
  },
})
