import { expect, test } from "vitest";
import {
  ASSET_LIMITS,
  fetchResponseBytesBounded,
  verifyRasterMagicBytes,
} from "../../src/adapters/chatgpt/assets";

const PNG_BYTES = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
]);
const ALLOWED = new Set(["image/png", "image/jpeg", "image/svg+xml"]);

test("B-R01: enforces timeout when response headers never arrive", async () => {
  let aborted = false;
  const fetchImpl: typeof fetch = (_url, init) =>
    new Promise((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => {
        aborted = true;
        reject(
          init.signal?.reason ?? new DOMException("Aborted", "AbortError"),
        );
      });
    });

  const t0 = performance.now();
  const res = await fetchResponseBytesBounded("https://chatgpt.com/slow.png", {
    timeoutMs: 60,
    allowedMimes: ALLOWED,
    fetchImpl,
  });
  expect(res).toEqual({ ok: false, reason: "timeout" });
  expect(aborted).toBe(true);
  expect(performance.now() - t0).toBeLessThan(1000);
});

test("B-R02 & B-R05: enforces end-to-end timeout when headers arrive but body stalls, never accepting truncated bytes on done:true", async () => {
  let streamCancelled = false;
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      // Valid 8-byte PNG header arrives immediately, then stream stalls
      controller.enqueue(PNG_BYTES.slice(0, 8));
    },
    cancel() {
      streamCancelled = true;
    },
  });
  const resp = new Response(stream, {
    status: 200,
    headers: { "Content-Type": "image/png" },
  });
  const fetchImpl: typeof fetch = async () => resp;

  const t0 = performance.now();
  const res = await fetchResponseBytesBounded(
    "https://chatgpt.com/stalled.png",
    {
      timeoutMs: 80,
      allowedMimes: ALLOWED,
      fetchImpl,
    },
  );
  expect(res).toEqual({ ok: false, reason: "timeout" });
  expect(streamCancelled).toBe(true);
  expect(resp.body?.locked).toBe(false);
  expect(performance.now() - t0).toBeLessThan(1000);
});

test("B-R03: cancels safely before headers without calling fetch when pre-aborted or during header wait", async () => {
  const preAborted = new AbortController();
  preAborted.abort(new DOMException("Cancelled", "AbortError"));
  let fetchCalled = false;
  await expect(
    fetchResponseBytesBounded("https://chatgpt.com/a.png", {
      signal: preAborted.signal,
      fetchImpl: async () => {
        fetchCalled = true;
        return new Response(PNG_BYTES);
      },
    }),
  ).rejects.toThrow();
  expect(fetchCalled).toBe(false);

  const ac = new AbortController();
  let innerAborted = false;
  const fetchImpl: typeof fetch = (_url, init) =>
    new Promise((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => {
        innerAborted = true;
        reject(
          init.signal?.reason ?? new DOMException("Aborted", "AbortError"),
        );
      });
    });
  setTimeout(() => ac.abort(new DOMException("User stop", "AbortError")), 40);
  await expect(
    fetchResponseBytesBounded("https://chatgpt.com/b.png", {
      signal: ac.signal,
      timeoutMs: 5000,
      fetchImpl,
    }),
  ).rejects.toThrow();
  expect(innerAborted).toBe(true);
});

test("B-R04 & B-R05: cancels promptly during pending body read, releases lock, and rejects truncated bytes", async () => {
  let streamCancelled = false;
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(PNG_BYTES.slice(0, 8));
    },
    cancel() {
      streamCancelled = true;
    },
  });
  const resp = new Response(stream, {
    status: 200,
    headers: { "Content-Type": "image/png" },
  });
  const ac = new AbortController();
  let removeCalled = false;
  const origRemove = ac.signal.removeEventListener.bind(ac.signal);
  ac.signal.removeEventListener = ((...args: Parameters<typeof origRemove>) => {
    removeCalled = true;
    return origRemove(...args);
  }) as typeof origRemove;

  setTimeout(() => ac.abort(new DOMException("User cancel", "AbortError")), 50);
  const t0 = performance.now();
  await expect(
    fetchResponseBytesBounded("https://chatgpt.com/mid.png", {
      signal: ac.signal,
      timeoutMs: 5000,
      allowedMimes: ALLOWED,
      fetchImpl: async () => resp,
    }),
  ).rejects.toThrow();
  expect(streamCancelled).toBe(true);
  expect(resp.body?.locked).toBe(false);
  expect(removeCalled).toBe(true);
  expect(performance.now() - t0).toBeLessThan(1000);
});

test("B-R06: rejects stream error after partial valid PNG bytes without returning partial buffer", async () => {
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(PNG_BYTES.slice(0, 8));
      setTimeout(() => controller.error(new TypeError("stream-cut")), 20);
    },
  });
  const resp = new Response(stream, {
    status: 200,
    headers: { "Content-Type": "image/png" },
  });
  const res = await fetchResponseBytesBounded("https://chatgpt.com/cut.png", {
    timeoutMs: 5000,
    allowedMimes: ALLOWED,
    fetchImpl: async () => resp,
  });
  expect(res).toEqual({ ok: false, reason: "fetch-error" });
  expect(resp.body?.locked).toBe(false);
});

test("B-R07, B-R08, B-R09, B-R10: retains exact bytes on success and enforces limits, MIME, auth, redirect, and credentials:omit", async () => {
  expect(ASSET_LIMITS.fetchTimeoutMs).toBe(10_000);
  expect(ASSET_LIMITS.maxAssetBytes).toBe(5 * 1024 * 1024);

  let seenInit: RequestInit | undefined;
  const okRes = await fetchResponseBytesBounded("https://chatgpt.com/ok.png", {
    allowedMimes: ALLOWED,
    fetchImpl: async (_url, init) => {
      seenInit = init;
      return new Response(PNG_BYTES, {
        status: 200,
        headers: { "Content-Type": "image/png; charset=binary" },
      });
    },
  });
  expect(seenInit?.credentials).toBe("omit");
  expect(seenInit?.redirect).toBe("error");
  expect(okRes.ok).toBe(true);
  if (okRes.ok) {
    expect(okRes.mime).toBe("image/png");
    expect(okRes.bytes).toEqual(PNG_BYTES);
    expect(verifyRasterMagicBytes(okRes.bytes, okRes.mime)).toBe(true);
  }

  // B-R08: oversized declared & streamed
  let declaredCancelled = false;
  const declStream = new ReadableStream<Uint8Array>({
    cancel() {
      declaredCancelled = true;
    },
  });
  const declRes = await fetchResponseBytesBounded(
    "https://chatgpt.com/big.png",
    {
      maxBytes: 10,
      allowedMimes: ALLOWED,
      fetchImpl: async () =>
        new Response(declStream, {
          status: 200,
          headers: { "Content-Type": "image/png", "Content-Length": "999" },
        }),
    },
  );
  expect(declRes).toEqual({ ok: false, reason: "too-large" });
  expect(declaredCancelled).toBe(true);

  const streamBigRes = await fetchResponseBytesBounded(
    "https://chatgpt.com/big2.png",
    {
      maxBytes: 10,
      allowedMimes: ALLOWED,
      fetchImpl: async () =>
        new Response(PNG_BYTES, {
          status: 200,
          headers: { "Content-Type": "image/png" },
        }),
    },
  );
  expect(streamBigRes).toEqual({ ok: false, reason: "too-large" });

  // B-R09: unsupported MIME cancels unused body
  let badMimeCancelled = false;
  const badMimeRes = await fetchResponseBytesBounded(
    "https://chatgpt.com/bad.html",
    {
      allowedMimes: ALLOWED,
      fetchImpl: async () =>
        new Response(
          new ReadableStream({
            cancel() {
              badMimeCancelled = true;
            },
          }),
          { status: 200, headers: { "Content-Type": "text/html" } },
        ),
    },
  );
  expect(badMimeRes).toEqual({
    ok: false,
    reason: "unsupported-mime",
    mime: "text/html",
  });
  expect(badMimeCancelled).toBe(true);

  // B-R10: 401/403 auth & redirect error
  const authRes = await fetchResponseBytesBounded(
    "https://chatgpt.com/401.png",
    {
      allowedMimes: ALLOWED,
      fetchImpl: async () => new Response("nope", { status: 401 }),
    },
  );
  expect(authRes).toEqual({ ok: false, reason: "auth", httpStatus: 401 });

  const redirRes = await fetchResponseBytesBounded(
    "https://chatgpt.com/redir.png",
    {
      allowedMimes: ALLOWED,
      fetchImpl: async () => {
        throw new TypeError("Failed to fetch (redirect error)");
      },
    },
  );
  expect(redirRes).toEqual({ ok: false, reason: "fetch-error" });
});
