import { writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = fileURLToPath(new URL(".", import.meta.url));
export const extensionPath = fileURLToPath(
  new URL("../../.output/poc-09-lifecycle", import.meta.url),
);
export const extensionName = "POC-09 Privacy and Lifecycle Feasibility";
export const policy =
  "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' blob:; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'";

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const resolve = createRequire(import.meta.resolve("wxt"));
  const { build } = await import(pathToFileURL(resolve.resolve("vite")).href);
  await build({
    root,
    base: "./",
    configFile: false,
    build: {
      outDir: extensionPath,
      emptyOutDir: true,
      target: "chrome130",
      modulePreload: false,
      assetsInlineLimit: 0,
    },
  });
  await writeFile(
    path.join(extensionPath, "manifest.json"),
    JSON.stringify({
      manifest_version: 3,
      name: extensionName,
      version: "0.0.1",
      content_security_policy: { extension_pages: policy },
    }),
  );
}
