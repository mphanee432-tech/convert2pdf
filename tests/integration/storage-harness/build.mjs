import { writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = fileURLToPath(new URL(".", import.meta.url));
export const harnessPath = fileURLToPath(
  new URL("../../../.output/m1-03-storage-harness", import.meta.url),
);
export const harnessName = "M1-03 Storage Integration Harness";
export const harnessCsp =
  "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' blob:; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'";

export async function buildStorageHarness() {
  const resolve = createRequire(import.meta.resolve("wxt"));
  const { build } = await import(pathToFileURL(resolve.resolve("vite")).href);
  await build({
    root,
    base: "./",
    configFile: false,
    logLevel: "silent",
    build: {
      outDir: harnessPath,
      emptyOutDir: true,
      target: "chrome130",
      modulePreload: false,
      assetsInlineLimit: 0,
    },
  });
  await writeFile(
    path.join(harnessPath, "manifest.json"),
    JSON.stringify({
      manifest_version: 3,
      name: harnessName,
      version: "0.0.1",
      content_security_policy: { extension_pages: harnessCsp },
    }),
  );
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  await buildStorageHarness();
}
