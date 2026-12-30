// The page a guest link opens (FR-RM-5), built apart from rcode's own page so
// it holds none of rcode's commands. `bun run build:web` makes it, and the
// server gives it at `/guest`.
import { resolve } from "node:path"
import tailwindcss from "@tailwindcss/vite"
import react from "@vitejs/plugin-react"
import { defineConfig } from "vite"

export default defineConfig({
  base: "/guest/",
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      "@": resolve(import.meta.dirname, "./src"),
    },
  },
  build: {
    outDir: "dist-guest",
    emptyOutDir: true,
    // Its content policy allows no inline scripts or styles.
    assetsInlineLimit: 0,
    rollupOptions: {
      input: resolve(import.meta.dirname, "guest.html"),
    },
  },
})
