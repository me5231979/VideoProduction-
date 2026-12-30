import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { describe, it } from "node:test";
import { Ledger, type LedgerEntry } from "../src/ledger.js";
import { withTempDir } from "./helpers.js";

function entry(partial: Partial<LedgerEntry> & Pick<LedgerEntry, "jobId" | "outlineHash">): LedgerEntry {
  return {
    outlinePath: "inbox/a.json",
    status: "running",
    startedAt: "2026-12-30T00:00:00.000Z",
    ...partial,
  };
}

describe("Ledger", () => {
  it("round-trips entries through an atomic save", async () => {
    await withTempDir("ledger-", async (dir) => {
      const file = path.join(dir, "ledger.json");
      const ledger = new Ledger(file);
      await ledger.upsert(entry({ jobId: "job-a", outlineHash: "aaa", status: "done" }));

      const reloaded = new Ledger(file);
      await reloaded.load();
      assert.equal(reloaded.get("job-a")?.status, "done");
      const raw = await readFile(file, "utf8");
      assert.equal(JSON.parse(raw)["job-a"].outlineHash, "aaa");
    });
  });

  it("keeps every concurrent upsert", async () => {
    await withTempDir("ledger-", async (dir) => {
      const file = path.join(dir, "ledger.json");
      const ledger = new Ledger(file);
      await Promise.all(
        Array.from({ length: 40 }, (_, i) =>
          ledger.upsert(
            entry({
              jobId: `job-${i}`,
              outlineHash: `hash-${i}`,
              status: "done",
              startedAt: `2026-12-30T00:00:${String(i).padStart(2, "0")}.000Z`,
            }),
          ),
        ),
      );

      const reloaded = new Ledger(file);
      await reloaded.load();
      assert.equal(reloaded.list().length, 40);
    });
  });

  it("lets only one concurrent claim win for the same hash", async () => {
    await withTempDir("ledger-", async (dir) => {
      const ledger = new Ledger(path.join(dir, "ledger.json"));
      const results = await Promise.all([
        ledger.claim(entry({ jobId: "job-a", outlineHash: "same" })),
        ledger.claim(entry({ jobId: "job-b", outlineHash: "same" })),
        ledger.claim(entry({ jobId: "job-c", outlineHash: "same" })),
      ]);
      const wins = results.filter((r) => r.claimed);
      const losses = results.filter((r) => !r.claimed);
      assert.equal(wins.length, 1);
      assert.equal(losses.length, 2);
      for (const loss of losses) {
        assert.equal(loss.claimed, false);
        if (!loss.claimed) assert.equal(loss.reason, "in_progress");
      }
    });
  });

  it("skips a hash that is already done", async () => {
    await withTempDir("ledger-", async (dir) => {
      const ledger = new Ledger(path.join(dir, "ledger.json"));
      await ledger.upsert(entry({ jobId: "job-a", outlineHash: "same", status: "done" }));
      const claim = await ledger.claim(entry({ jobId: "job-b", outlineHash: "same" }));
      assert.equal(claim.claimed, false);
      if (!claim.claimed) assert.equal(claim.reason, "done");
    });
  });
});
