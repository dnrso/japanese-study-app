import { defineConfig } from "vite";

function manualChunks(id) {
  if (!id.includes("node_modules")) {
    return undefined;
  }
  if (id.includes("@supabase") || id.includes("iceberg-js")) {
    return "supabase";
  }
  if (
    id.includes("markdown-it") ||
    id.includes("linkify-it") ||
    id.includes("mdurl") ||
    id.includes("uc.micro") ||
    id.includes("entities") ||
    id.includes("punycode")
  ) {
    return "markdown";
  }
  if (id.includes("@capacitor")) {
    return "capacitor";
  }
  return undefined;
}

export default defineConfig({
  base: "./",
  build: {
    outDir: "dist",
    emptyOutDir: true,
    rollupOptions: {
      output: {
        manualChunks
      }
    }
  }
});
