import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";

export async function serveFixture() {
  const fixture = await readFile(new URL("./fixture.html", import.meta.url));
  const server = createServer((request, response) => {
    if (request.method !== "GET" || request.url !== "/poc-01/fixture.html") {
      response.writeHead(404).end();
      return;
    }
    response
      .writeHead(200, {
        "Content-Type": "text/html; charset=utf-8",
        "Content-Security-Policy":
          "default-src 'none'; img-src data:; base-uri 'none'; form-action 'none'",
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      })
      .end(fixture);
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  return {
    server,
    url: "http://127.0.0.1:" + server.address().port + "/poc-01/fixture.html",
  };
}

if (
  process.argv[1] &&
  pathToFileURL(process.argv[1]).href === import.meta.url
) {
  const { url } = await serveFixture();
  console.log(url);
}
