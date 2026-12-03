import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildFidelityDocument, buildMultipageDocument } from "./fixtures.ts";
import { renderPdfHtml } from "./render-html.ts";

export const extensionPath = fileURLToPath(
  new URL("../../.output/poc-05-print", import.meta.url),
);
export const extensionName = "POC-05-01 Native Print";
export const variants = [
  {
    fixture: "fidelity",
    paperSize: "A4",
    orientation: "portrait",
    marginMm: 15,
    width: 595,
    height: 842,
  },
  {
    fixture: "fidelity",
    paperSize: "A4",
    orientation: "landscape",
    marginMm: 15,
    width: 842,
    height: 595,
  },
  {
    fixture: "fidelity",
    paperSize: "A3",
    orientation: "portrait",
    marginMm: 20,
    width: 842,
    height: 1191,
  },
  {
    fixture: "fidelity",
    paperSize: "Letter",
    orientation: "portrait",
    marginMm: 15,
    width: 612,
    height: 792,
  },
  {
    fixture: "mixed",
    paperSize: "A4",
    orientation: "portrait",
    marginMm: 15,
    width: 595,
    height: 842,
  },
  {
    fixture: "text",
    paperSize: "A4",
    orientation: "portrait",
    marginMm: 15,
    width: 595,
    height: 842,
  },
];

export const pageName = ({ fixture, paperSize, orientation, marginMm }) =>
  `${fixture}-${paperSize}-${orientation}-${marginMm}.html`;

export const pngBytes = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);

export async function buildExtension() {
  await mkdir(path.join(extensionPath, "assets"), { recursive: true });
  const manifest = {
    manifest_version: 3,
    name: extensionName,
    version: "0.0.1",
    content_security_policy: {
      extension_pages:
        "default-src 'none'; script-src 'self'; object-src 'none'; style-src 'self'; img-src 'self'; base-uri 'none'; form-action 'none'",
    },
  };
  await writeFile(
    path.join(extensionPath, "manifest.json"),
    JSON.stringify(manifest),
  );
  await writeFile(
    path.join(extensionPath, "assets/synthetic-chart.png"),
    pngBytes,
  );

  const documents = {
    fidelity: buildFidelityDocument(),
    mixed: buildMultipageDocument(),
    text: buildMultipageDocument(true),
  };
  for (const variant of variants) {
    const { fixture, paperSize, orientation, marginMm } = variant;
    const { html, css } = renderPdfHtml(documents[fixture], {
      paperSize,
      orientation,
      marginMm,
    });
    await writeFile(path.join(extensionPath, pageName(variant)), html);
    await writeFile(
      path.join(
        extensionPath,
        `print-${paperSize}-${orientation}-${marginMm}.css`,
      ),
      css,
    );
  }
  return documents;
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  await buildExtension();
  console.log(`Load unpacked: ${extensionPath}`);
  for (const variant of variants)
    console.log(`chrome-extension://<extension-id>/${pageName(variant)}`);
}
