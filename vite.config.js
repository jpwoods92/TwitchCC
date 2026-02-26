import { defineConfig } from "vite";
import { resolve } from "path";

// https://vitejs.dev/config/
export default defineConfig({
  build: {
    // The output directory for the build.
    outDir: "dist",
    // We need to configure Rollup to handle multiple entry points for the extension.
    rollupOptions: {
      input: {
        background: resolve(__dirname, "src/background.js"),
        content: resolve(__dirname, "src/content.js"),
        offscreen: resolve(__dirname, "src/offscreen.js"),
        processor: resolve(__dirname, "src/processor.js"),
      },
      output: {
        // We need to disable the hash in the filenames for the extension
        // because the manifest.json refers to them by a static name.
        entryFileNames: `[name].js`,
        chunkFileNames: `chunks/[name].js`,
        assetFileNames: `assets/[name].[ext]`,
        // The output format should be 'es' for modern extensions.
        format: "es",
      },
    },
    // Disable minification for easier debugging during development.
    minify: false,
  },
});
