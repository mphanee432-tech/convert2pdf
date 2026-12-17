import { createRequire } from "node:module";
import { arch, cpus, platform, totalmem } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { expect, test } from "@playwright/test";

test.use({
  launchOptions: {
    chromiumSandbox: true,
    args: ["--enable-precise-memory-info"],
  },
});

const origin = "https://udm-calibration.test";
const candidateLimits = [
  100_000, 200_000, 400_000, 800_000, 1_000_000, 2_000_000,
];
const repetitions = 5;
let modules;

test.beforeAll(async () => {
  const resolve = createRequire(import.meta.resolve("wxt"));
  const { build } = await import(pathToFileURL(resolve.resolve("vite")).href);
  const result = await build({
    configFile: false,
    logLevel: "silent",
    build: {
      write: false,
      target: "chrome130",
      lib: {
        entry: {
          schema: path.resolve("src/document/schema.ts"),
          transfer: path.resolve("src/application/chunk-transfer.ts"),
          messages: path.resolve("src/application/messages.ts"),
          storage: path.resolve("src/infrastructure/storage/invariants.ts"),
        },
        formats: ["es"],
        fileName: (_format, name) => name + ".js",
      },
    },
  });
  modules = new Map(
    result[0].output
      .filter((entry) => entry.type === "chunk")
      .map(({ fileName, code }) => ["/" + fileName, code]),
  );
});

test("calibrates UDM validation budgets on synthetic single-message chunks", async ({
  page,
  browser,
}, testInfo) => {
  test.setTimeout(300_000);
  await page.route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    if (url.pathname === "/") {
      return route.fulfill({
        contentType: "text/html",
        body: "<!doctype html><title>Synthetic UDM calibration</title>",
      });
    }
    const code = modules.get(url.pathname);
    return code === undefined
      ? route.abort()
      : route.fulfill({ contentType: "application/javascript", body: code });
  });
  await page.goto(origin);

  const report = await page.evaluate(
    async ({ candidateLimits, repetitions }) => {
      const {
        enforceUdmBudget,
        parseDocumentChunk,
        PROVISIONAL_VALIDATION_LIMITS: defaults,
        UdmBudgetError,
      } = await import("/schema.js");
      const { encodeChunkToSegments, ChunkTransferAssembler } =
        await import("/transfer.js");
      const { MAX_SEGMENTED_CHUNK_BYTES: transportLimit } =
        await import("/messages.js");
      const { inspectChunkInvariants } = await import("/storage.js");
      const encoder = new TextEncoder();
      const metricKeys = {
        maxNodesPerCall: "budget-nodes",
        maxCharsPerCall: "budget-chars",
        maxDepth: "budget-depth",
      };
      const probeBounds = {
        maxNodesPerCall: Infinity,
        maxCharsPerCall: Infinity,
        maxDepth: Infinity,
      };

      // Find the exact first passing budget with the production visitor. This
      // counts keys, values, arrays, and depth by its rules without copying them.
      // These untimed probes use only known, shallow synthetic fixture objects.
      function measureMetric(chunk, key) {
        function fits(limit) {
          try {
            enforceUdmBudget(chunk, { ...probeBounds, [key]: limit });
            return true;
          } catch (error) {
            if (
              error instanceof UdmBudgetError &&
              error.code === metricKeys[key]
            )
              return false;
            throw error;
          }
        }
        let high = 1;
        while (!fits(high)) high *= 2;
        let low = 0;
        while (low < high) {
          const mid = Math.floor((low + high) / 2);
          if (fits(mid)) high = mid;
          else low = mid + 1;
        }
        return low;
      }

      function richChunk(tableRows = 12) {
        let order = 0;
        const block = (type, fields) => {
          const sourceOrder = order++;
          return {
            type,
            id: "b-" + sourceOrder,
            provenance: { sourceOrder },
            ...fields,
          };
        };
        const text = (value) => ({ type: "text", value });
        const paragraph = (...children) => block("paragraph", { children });
        const math = {
          sourceKind: "latex",
          displayMode: false,
          originalLatex: "x^2+1",
          derivedMathml: "<math><mi>x</mi></math>",
        };
        const message = block("conversation-message", {
          role: "assistant",
          children: [],
        });
        message.provenance.sourceId = "synthetic-message";
        const table = block("table", { rows: [] });
        for (let row = 0; row < tableRows; row++) {
          table.rows.push(
            Array.from({ length: 4 }, (_, col) => ({
              header: row === 0,
              children: [
                paragraph(text("Cell " + row + "/" + col), {
                  type: "inline-math",
                  math: { ...math },
                }),
              ],
            })),
          );
        }
        const list = block("list", { ordered: true, start: 1, items: [] });
        list.items.push([paragraph(text("List item"))]);
        const nested = block("blockquote", { children: [] });
        nested.children.push(paragraph(text("Nested item")));
        list.items.push([nested]);
        const code = block("code", {
          language: "js",
          value: "\tconst x = 1;  \n\n",
        });
        const equation = block("equation", {
          math: { ...math, displayMode: true },
        });
        const dense = paragraph(
          { type: "text", value: "Rich text ", marks: ["bold", "italic"] },
          {
            type: "link",
            href: "https://example.test/",
            children: [text("link")],
          },
          { type: "inline-code", value: "x" },
          { type: "break" },
        );
        message.children.push(table, list, code, equation, dense);
        return {
          chunk: { chunkIndex: 0, blocks: [message] },
          dense,
          code,
          block,
        };
      }

      const nodeMetric = "maxNodesPerCall";
      const { chunk: sample, dense: sampleDense } = richChunk();
      const baseNodes = measureMetric(sample, nodeMetric);
      const baseBytes = encoder.encode(JSON.stringify(sample)).byteLength;
      const paddingIndex = sampleDense.children.length;
      sampleDense.children.push({ type: "break" });
      const breakCost = measureMetric(sample, nodeMetric) - baseNodes;
      const breakBytes =
        encoder.encode(JSON.stringify(sample)).byteLength - baseBytes;
      sampleDense.children[paddingIndex] = { type: "text", value: "x" };
      const textCost = measureMetric(sample, nodeMetric) - baseNodes;

      function withNodes(target) {
        const { chunk, dense } = richChunk();
        let remaining = target - baseNodes;
        // A few text inlines make the exact boundary reachable. Breaks provide
        // the node-heavy stress profile without large strings masking the cap.
        for (let i = 0; remaining % breakCost !== 0 && i < breakCost; i++) {
          dense.children.push({ type: "text", value: "x" });
          remaining -= textCost;
        }
        if (remaining < 0 || remaining % breakCost !== 0)
          throw new Error("Fixture cannot reach the requested node count.");
        for (let i = 0; i < remaining / breakCost; i++)
          dense.children.push({ type: "break" });
        return chunk;
      }

      const fixtures = [
        { name: "mixed-control", make: () => richChunk().chunk },
      ];
      for (const limit of candidateLimits) {
        for (const offset of [-1, 0, 1]) {
          const target = limit + offset;
          fixtures.push({
            name: "nodes-" + target,
            make: () => withNodes(target),
            nodeVisits: target,
          });
        }
      }
      const denseTarget =
        baseNodes +
        Math.floor((transportLimit - baseBytes) / breakBytes) * breakCost;
      fixtures.push(
        {
          name: "node-heavy-transport-edge",
          make: () => withNodes(denseTarget),
          nodeVisits: denseTarget,
          mustFitTransport: true,
        },
        {
          name: "rich-table-and-math",
          make: () => richChunk(1024).chunk,
          mustFitTransport: true,
        },
      );
      for (const offset of [-1, 0, 1]) {
        const characters = defaults.maxCharsPerCall + offset;
        fixtures.push({
          name: "characters-" + characters,
          characters,
          make() {
            const { chunk, code } = richChunk();
            code.value = "";
            code.value = "x".repeat(
              characters - measureMetric(chunk, "maxCharsPerCall"),
            );
            return chunk;
          },
        });
        const depth = defaults.maxDepth + offset;
        fixtures.push({
          name: "depth-" + depth,
          depth,
          make() {
            const { chunk, block } = richChunk();
            const siblings = chunk.blocks[0].children;
            let parent = siblings;
            // Each blockquote adds an object and a children array to the path.
            const leafDepth = depth % 2 === 0 ? 8 : 7;
            for (let level = leafDepth; level < depth; level += 2) {
              const quote = block("blockquote", { children: [] });
              parent.push(quote);
              parent = quote.children;
            }
            const inline = { type: "text", value: "Deep leaf" };
            if (depth % 2 === 0) inline.marks = ["bold"];
            parent.push(block("paragraph", { children: [inline] }));
            return chunk;
          },
        });
        const serializedBytes = transportLimit + offset;
        fixtures.push({
          name: "transport-" + serializedBytes,
          serializedBytes,
          make() {
            const { chunk, code } = richChunk();
            code.value = "";
            const extra =
              serializedBytes -
              encoder.encode(JSON.stringify(chunk)).byteLength;
            code.value =
              "界".repeat(Math.floor(extra / 3)) + "x".repeat(extra % 3);
            return chunk;
          },
        });
      }

      const heap = () => performance.memory?.usedJSHeapSize ?? null;
      async function measure(operation) {
        await operation(); // Untimed warmup for each fixture and operation.
        const samples = [];
        for (let run = 0; run < repetitions; run++) {
          const heapBefore = heap();
          const started = performance.now();
          const outcome = await operation();
          const ms = performance.now() - started;
          const heapAfter = heap();
          samples.push({ ms, outcome, heapBefore, heapAfter });
        }
        const times = samples.map(({ ms }) => ms).sort((a, b) => a - b);
        const after = samples
          .map(({ heapAfter }) => heapAfter)
          .filter((n) => n !== null);
        return {
          outcomes: [...new Set(samples.map(({ outcome }) => outcome))],
          medianMs: times[Math.floor(times.length / 2)],
          worstMs: times.at(-1),
          maxObservedPostHeapBytes: after.length ? Math.max(...after) : null,
          samples,
        };
      }

      function budgetOutcome(operation) {
        try {
          operation();
          return "accepted";
        } catch (error) {
          if (error instanceof UdmBudgetError) return error.code;
          throw error;
        }
      }

      function storageOutcome(operation) {
        try {
          operation();
          return "accepted";
        } catch (error) {
          if (
            error.code === "invalid-chunk" &&
            typeof error.detail === "string"
          )
            return error.detail.split(" ").at(-1);
          throw error;
        }
      }

      const rows = [];
      for (const { make, name, ...expected } of fixtures) {
        const json = JSON.stringify(make());
        // Candidate validation sees the same plain JSON shape as reassembly.
        const chunk = JSON.parse(json);
        const metrics = {
          nodeVisits: measureMetric(chunk, nodeMetric),
          characters: measureMetric(chunk, "maxCharsPerCall"),
          depth: measureMetric(chunk, "maxDepth"),
          serializedBytes: encoder.encode(json).byteLength,
        };
        const classification = {
          withinDefaultChars: metrics.characters <= defaults.maxCharsPerCall,
          withinTransportLimit: metrics.serializedBytes <= transportLimit,
          withinDefaultDepth: metrics.depth <= defaults.maxDepth,
          exceedsDefaultCharsOrTransport:
            metrics.characters > defaults.maxCharsPerCall ||
            metrics.serializedBytes > transportLimit,
          isolatedNodeExperiment:
            typeof expected.nodeVisits === "number" &&
            (metrics.characters > defaults.maxCharsPerCall ||
              metrics.serializedBytes > transportLimit),
        };
        const candidates = [];
        for (const limit of candidateLimits) {
          const budget = { maxNodesPerCall: limit };
          const isolatedNodeBudget = {
            maxNodesPerCall: limit,
            maxCharsPerCall: Infinity,
            maxDepth: defaults.maxDepth,
          };
          candidates.push({
            limit,
            visitor: await measure(() =>
              budgetOutcome(() => enforceUdmBudget(chunk, budget)),
            ),
            validation: await measure(() =>
              budgetOutcome(() => parseDocumentChunk(chunk, budget)),
            ),
            isolatedNodeVisitor: classification.isolatedNodeExperiment
              ? await measure(() =>
                  budgetOutcome(() =>
                    enforceUdmBudget(chunk, isolatedNodeBudget),
                  ),
                )
              : null,
          });
        }

        const encodeStarted = performance.now();
        const transfer = await encodeChunkToSegments({
          sessionId: "synthetic-session",
          jobId: "synthetic-job",
          documentId: "synthetic-document",
          sequence: chunk.chunkIndex,
          chunk,
        });
        const encodeMs = performance.now() - encodeStarted;
        const storage = await measure(() =>
          storageOutcome(() => inspectChunkInvariants(chunk)),
        );
        const expectedReassembly = storage.outcomes.includes("accepted")
          ? JSON.stringify(inspectChunkInvariants(chunk).chunk)
          : null;
        let reassembly = null;
        if (transfer.ok) {
          async function reassemble(verifyExactChunk = false) {
            const assembler = new ChunkTransferAssembler();
            for (const part of transfer.segments) {
              const result = await assembler.receive(part);
              if (!result.ok) {
                if (assembler.hasPending(part.sessionId))
                  throw new Error("Rejected final part left staged data.");
                return result.detail?.split(" ").at(-1) ?? result.code;
              }
              if (result.complete) {
                if (assembler.hasPending(part.sessionId))
                  throw new Error("Completed transfer left staged data.");
                if (
                  verifyExactChunk &&
                  JSON.stringify(result.chunk) !== expectedReassembly
                )
                  throw new Error("Reassembly changed the validated chunk.");
                return "accepted";
              }
            }
            throw new Error("Segmented transfer did not complete.");
          }
          await reassemble(true);
          reassembly = await measure(() => reassemble());
        }
        rows.push({
          name,
          expected,
          classification,
          metrics,
          candidates,
          storage,
          transport: {
            encodeMs,
            outcome: transfer.ok ? "segmented" : transfer.code,
            parts: transfer.ok ? transfer.segments.length : 0,
            reassembly,
          },
        });
        // Allow buffered browser work to settle between fixtures, outside timing.
        await new Promise((resolve) => setTimeout(resolve, 0));
      }

      // Production still uses the default in both reassembly and storage.
      // Rank only fixtures that pass the unchanged transport, depth and char caps.
      const eligible = rows.filter(
        ({ metrics, transport }) =>
          transport.outcome === "segmented" &&
          metrics.characters <= defaults.maxCharsPerCall &&
          metrics.depth <= defaults.maxDepth,
      );
      const smallestFit = candidateLimits.find((limit) =>
        eligible.every(
          ({ candidates }) =>
            candidates
              .find((candidate) => candidate.limit === limit)
              .validation.outcomes.join() === "accepted",
        ),
      );
      const largestEligibleNodeCount = Math.max(
        ...eligible.map(({ metrics }) => metrics.nodeVisits),
      );
      const selected = eligible
        .map(
          ({ candidates }) =>
            candidates.find(({ limit }) => limit === smallestFit)?.validation,
        )
        .filter(Boolean);
      return {
        userAgent: navigator.userAgent,
        repetitions,
        defaults,
        transportLimit,
        memoryMethod:
          heap() === null
            ? "unavailable"
            : "Chromium usedJSHeapSize before and after each sample; includes browser allocations and GC, no peak measurement",
        recommendation: {
          smallestFit: smallestFit ?? null,
          largestEligibleNodeCount,
          worstValidationMs: selected.length
            ? Math.max(...selected.map(({ worstMs }) => worstMs))
            : null,
          scope:
            "Smallest tested candidate covering the transport-admissible synthetic workload. Review observed times and heap use on target hardware before any production change.",
        },
        rows,
      };
    },
    { candidateLimits, repetitions },
  );

  await testInfo.attach("udm-budget-calibration.json", {
    body: JSON.stringify(
      {
        chromium: browser.version(),
        host: {
          platform: platform(),
          architecture: arch(),
          cpu: cpus()[0]?.model ?? null,
          memoryBytes: totalmem(),
        },
        ...report,
      },
      null,
      2,
    ),
    contentType: "application/json",
  });
  console.log("UDM calibration recommendation", report.recommendation);
  console.table(
    report.rows.flatMap(({ name, classification, metrics, candidates }) =>
      candidates.map(({ limit, validation, isolatedNodeVisitor }) => ({
        fixture: name,
        scope: classification.isolatedNodeExperiment
          ? "isolated-node"
          : classification.exceedsDefaultCharsOrTransport
            ? "exceeds-char-or-transport"
            : "within-default-envelope",
        nodes: metrics.nodeVisits,
        chars: metrics.characters,
        bytes: metrics.serializedBytes,
        limit,
        outcome: validation.outcomes.join(),
        isolatedNodeOutcome: isolatedNodeVisitor
          ? isolatedNodeVisitor.outcomes.join()
          : "-",
        medianMs: validation.medianMs,
        worstMs: validation.worstMs,
      })),
    ),
  );

  for (const {
    name,
    expected,
    classification,
    metrics,
    candidates,
    transport,
    storage,
  } of report.rows) {
    const { mustFitTransport, ...expectedMetrics } = expected;
    expect(metrics, name).toMatchObject(expectedMetrics);
    if (mustFitTransport) {
      expect(transport.outcome, name).toBe("segmented");
      expect(transport.parts, name).toBeGreaterThan(1);
      expect(metrics.nodeVisits, name).toBeGreaterThan(100_000);
      expect(metrics.nodeVisits, name).toBeLessThanOrEqual(
        report.defaults.maxNodesPerCall,
      );
    }
    for (const {
      limit,
      visitor,
      validation,
      isolatedNodeVisitor,
    } of candidates) {
      const violated = [];
      if (metrics.depth > report.defaults.maxDepth)
        violated.push("budget-depth");
      if (metrics.characters > report.defaults.maxCharsPerCall)
        violated.push("budget-chars");
      if (metrics.nodeVisits > limit) violated.push("budget-nodes");

      expect(visitor.outcomes, name + " visitor " + limit).toHaveLength(1);
      expect(validation.outcomes, name + " parser " + limit).toEqual(
        visitor.outcomes,
      );
      if (violated.length === 0) {
        expect(visitor.outcomes, name + " visitor " + limit).toEqual([
          "accepted",
        ]);
      } else if (violated.length === 1) {
        expect(visitor.outcomes, name + " visitor " + limit).toEqual([
          violated[0],
        ]);
      } else {
        // Multi-limit fixtures stop at whichever exceeded ceiling traversal hits first.
        expect(violated, name + " multi-limit " + limit).toContain(
          visitor.outcomes[0],
        );
      }

      if (isolatedNodeVisitor) {
        const expectedIsolated =
          metrics.depth > report.defaults.maxDepth
            ? "budget-depth"
            : metrics.nodeVisits > limit
              ? "budget-nodes"
              : "accepted";
        expect(
          isolatedNodeVisitor.outcomes,
          name + " isolated-node " + limit,
        ).toEqual([expectedIsolated]);
      }
    }
    if (classification.isolatedNodeExperiment) {
      expect(
        metrics.characters > report.defaults.maxCharsPerCall ||
          metrics.serializedBytes > report.transportLimit,
        name,
      ).toBe(true);
    }
    const baseline = candidates.find(
      ({ limit }) => limit === report.defaults.maxNodesPerCall,
    );
    expect(storage.outcomes, name + " storage").toEqual(
      baseline.validation.outcomes,
    );
    if (metrics.serializedBytes > report.transportLimit) {
      expect(transport.outcome, name).toBe("chunk-too-large");
    } else {
      expect(transport.outcome, name).toBe("segmented");
      expect(transport.reassembly.outcomes, name).toEqual(
        baseline.validation.outcomes,
      );
    }
  }
  expect(report.recommendation.largestEligibleNodeCount).toBeGreaterThan(
    100_000,
  );
  expect(report.recommendation.largestEligibleNodeCount).toBeLessThanOrEqual(
    report.defaults.maxNodesPerCall,
  );
  expect(report.recommendation.smallestFit).not.toBeNull();
});
