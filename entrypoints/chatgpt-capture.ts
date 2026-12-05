import { captureDynamicChatGPT } from "../src/adapters/chatgpt/dynamic";

export default defineUnlistedScript(() => {
  const host = globalThis as Record<string, unknown>;
  host.__gptToPdfCapturePromise = captureDynamicChatGPT(document, {
    collectAssets: true,
    // Native <details> expansion disabled during live integration until verified non-destructive.
    allowDetailsExpansion: false,
  }).then((res) => ({
    snapshot: res.snapshot,
    coverage: res.coverage,
    reason: res.reason,
    diagnostics: res.diagnostics,
    assetCount: res.blobs?.size ?? 0,
  }));
});
