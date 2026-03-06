import { defineConfig, loadEnv, PluginOption } from "vite";
import { resolve } from "path";
import { crx, ManifestV3Export } from "@crxjs/vite-plugin";
import chromeManifest from "./public/manifest.chrome.json";
import firefoxManifest from "./public/manifest.firefox.json";
import { readFileSync, writeFileSync } from "fs";

const manifestMap = {
  chrome: chromeManifest,
  firefox: firefoxManifest,
};

const postProcessManifest = (target: "chrome" | "firefox"): PluginOption => ({
  name: "post-process-manifest",
  apply: "build",
  enforce: "post",
  writeBundle(options) {
    if (target === "firefox") {
      const manifestPath = resolve(options.dir!, "manifest.json");
      const manifest = JSON.parse(readFileSync(manifestPath, "utf-8")) as {
        web_accessible_resources: unknown[];
      };
      if (manifest && Array.isArray(manifest.web_accessible_resources)) {
        for (const resource of manifest.web_accessible_resources) {
          delete (resource as { use_dynamic_url?: boolean }).use_dynamic_url;
        }
      }
      writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));
    }
  },
});

// https://vitejs.dev/config/
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "");
  const target = (env.VITE_BUILD_TARGET || "chrome") as "chrome" | "firefox";
  const manifest = manifestMap[target] as ManifestV3Export;

  return {
    plugins: [crx({ manifest }), postProcessManifest(target)],
    resolve: {
      alias: {
        "@": resolve(__dirname, "src"),
      },
    },
    worker: {
      rollupOptions: {
        output: {
          assetFileNames: (assetInfo) => {
            const name = assetInfo.names?.[0] ?? "";
            if (name.endsWith(".wasm") || name.endsWith(".mjs")) {
              return "models/[name][extname]";
            }
            return "assets/[name]-[hash][extname]";
          },
        },
      },
    },
    build: {
      outDir: `dist/${target}`,
      minify: false,
      rollupOptions: {
        input: {
          popup: resolve(__dirname, "popup.html"),
          processor: resolve(__dirname, "src/processor.ts"),
          ...(target === "chrome"
            ? { offscreen: resolve(__dirname, "offscreen.html") }
            : {}),
        },
        output: {
          entryFileNames: (chunk) => {
            if (chunk.name === "processor") return "processor.js";
            return "assets/[name]-[hash].js";
          },
          chunkFileNames: "assets/[name]-[hash].js",
        },
      },
    },
  };
});
