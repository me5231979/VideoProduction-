import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { describe, it } from "node:test";
import { outlineJobId, runBatch } from "../src/batch.js";
import { Ledger } from "../src/ledger.js";
import type { ProduceResult } from "../src/pipeline.js";
import { sampleOutline, withTempDir } from "./helpers.js";

async function writeOutline(dir: string, name: string, body: unknown = sampleOutline) {
  const file = path.join(dir, name);
  await writeFile(file, JSON.stringify(body, null, 2));
  return file;
}

function fakeResult(jobId: string): ProduceResult {
  return {
    jobId,
    isTest: false,
    scriptPath: `work/${jobId}/script.json`,
    finalVideoPath: `output/${jobId}.mp4`,
  };
}

describe("runBatch", () => {
  it("rejects a concurrency value that would otherwise do nothing", async () => {
    await withTempDir("batch-", async (dir) => {
      await assert.rejects(
        () =>
          runBatch({
            inboxDir: dir,
            ledgerPath: path.join(dir, "ledger.json"),
            concurrency: Number("abc"),
            produce: async ({ jobId }) => fakeResult(jobId),
          }),
        /Invalid --concurrency/,
      );
    });
  });

  it("skips an outline that is already done", async () => {
    await withTempDir("batch-", async (dir) => {
      const inbox = path.join(dir, "inbox");
      await mkdir(inbox);
      const outlinePath = await writeOutline(inbox, "crm.json");
      const ledgerPath = path.join(dir, "ledger.json");
      const raw = JSON.stringify(sampleOutline, null, 2);
      const { createHash } = await import("node:crypto");
      const hash = createHash("sha256").update(raw).digest("hex").slice(0, 16);
      const jobId = outlineJobId(sampleOutline.title, hash);

      const ledger = new Ledger(ledgerPath);
      await ledger.upsert({
        jobId,
        outlinePath,
        outlineHash: hash,
        status: "done",
        startedAt: "2026-12-30T00:00:00.000Z",
      });

      let calls = 0;
      const summary = await runBatch({
        inboxDir: inbox,
        ledgerPath,
        produce: async ({ jobId: id }) => {
          calls += 1;
          return fakeResult(id);
        },
      });

      assert.equal(calls, 0);
      assert.deepEqual(summary.skipped, [outlinePath]);
      assert.deepEqual(summary.produced, []);
    });
  });

  it("produces a new outline once and records it as done", async () => {
    await withTempDir("batch-", async (dir) => {
      const inbox = path.join(dir, "inbox");
      await mkdir(inbox);
      await writeOutline(inbox, "crm.json");
      const ledgerPath = path.join(dir, "ledger.json");

      const summary = await runBatch({
        inboxDir: inbox,
        ledgerPath,
        produce: async ({ jobId }) => fakeResult(jobId),
      });

      assert.equal(summary.produced.length, 1);
      const ledger = new Ledger(ledgerPath);
      await ledger.load();
      assert.equal(ledger.list()[0]?.status, "done");
    });
  });

  it("does not start the same outline twice under concurrency", async () => {
    await withTempDir("batch-", async (dir) => {
      const inbox = path.join(dir, "inbox");
      await mkdir(inbox);
      await writeOutline(inbox, "a.json");
      await writeOutline(inbox, "b.json");
      const ledgerPath = path.join(dir, "ledger.json");

      let calls = 0;
      const summary = await runBatch({
        inboxDir: inbox,
        ledgerPath,
        concurrency: 2,
        produce: async ({ jobId }) => {
          calls += 1;
          await new Promise((r) => setTimeout(r, 50));
          return fakeResult(jobId);
        },
      });

      assert.equal(calls, 1);
      assert.equal(summary.produced.length, 1);
      assert.equal(summary.skipped.length, 1);
    });
  });

  it("retries a previously failed outline", async () => {
    await withTempDir("batch-", async (dir) => {
      const inbox = path.join(dir, "inbox");
      await mkdir(inbox);
      const outlinePath = await writeOutline(inbox, "crm.json");
      const ledgerPath = path.join(dir, "ledger.json");
      const raw = JSON.stringify(sampleOutline, null, 2);
      const { createHash } = await import("node:crypto");
      const hash = createHash("sha256").update(raw).digest("hex").slice(0, 16);

      const ledger = new Ledger(ledgerPath);
      await ledger.upsert({
        jobId: outlineJobId(sampleOutline.title, hash),
        outlinePath,
        outlineHash: hash,
        status: "failed",
        startedAt: "2026-12-30T00:00:00.000Z",
        error: "previous",
      });

      const summary = await runBatch({
        inboxDir: inbox,
        ledgerPath,
        produce: async ({ jobId }) => fakeResult(jobId),
      });
      assert.equal(summary.produced.length, 1);
    });
  });
});
