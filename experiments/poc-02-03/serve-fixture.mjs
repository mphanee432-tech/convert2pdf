import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";

export async function serveConversation() {
  const document = await readFile(new URL("./fixture.html", import.meta.url));
  const assets = new Map();
  for (const [name, type] of [
    ["fixture.mjs", "text/javascript"],
    ["fixture.css", "text/css"],
  ]) {
    assets.set("/poc-02-03/" + name, {
      body: await readFile(new URL("./" + name, import.meta.url)),
      type,
    });
  }
  const routes = [
    "complete",
    "missing",
    "unknown",
    "infinite",
    "stall",
    "conflict",
  ];
  for (const route of routes)
    assets.set("/poc-02-03/" + route, { body: document, type: "text/html" });
  const server = createServer((request, response) => {
    const resource = request.method === "GET" && assets.get(request.url);
    if (!resource) {
      response.writeHead(404).end();
      return;
    }
    response
      .writeHead(200, {
        "Content-Type": resource.type + "; charset=utf-8",
        "Content-Security-Policy":
          "default-src 'none'; script-src 'self'; style-src 'self'; img-src data:; base-uri 'none'; form-action 'none'",
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      })
      .end(resource.body);
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  return {
    server,
    base: "http://127.0.0.1:" + server.address().port + "/poc-02-03/",
    routes,
  };
}
if (
  process.argv[1] &&
  pathToFileURL(process.argv[1]).href === import.meta.url
) {
  const { base, routes } = await serveConversation();
  for (const route of routes) console.log(base + route);
}
