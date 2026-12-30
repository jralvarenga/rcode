import { resolve } from "node:path"
import tailwindcss from "@tailwindcss/vite"
import { tanstackRouter } from "@tanstack/router-plugin/vite"
import react from "@vitejs/plugin-react"
import { defineConfig } from "vite"

const root = import.meta.dirname

// Builds the app's window for the landing page, with `demo/` in Rust's place.
export default defineConfig({
  // The landing page serves it from there.
  base: "/demo/",
  publicDir: false,
  plugins: [
    tanstackRouter({ target: "react", autoCodeSplitting: true }),
    react(),
    tailwindcss(),
    {
      // Vite keeps the page in `demo/`, which `base` already says.
      name: "demo-page",
      enforce: "post",
      generateBundle(_, bundle) {
        const page = bundle["demo/index.html"]
        if (page) page.fileName = "index.html"
      },
    },
  ],
  resolve: { alias: { "@": resolve(root, "src") } },
  server: { port: 1430, strictPort: true },
  build: {
    outDir: resolve(root, "../landing/public/demo"),
    emptyOutDir: true,
    rolldownOptions: { input: resolve(root, "demo/index.html") },
  },
})
