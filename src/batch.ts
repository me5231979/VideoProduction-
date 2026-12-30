import { createHash } from "node:crypto";
import { readFile, readdir, mkdir } from "node:fs/promises";
import path from "node:path";
import { existsSync } from "node:fs";
import { config, isSynthesiaConfigured } from "./config.js";
import { parseConcurrency } from "./concurrency.js";
import { Ledger } from "./ledger.js";
import { produceVideo, type ProduceResult } from "./pipeline.js";
import { assertMediaTools } from "./compose/ffmpeg.js";
import { Outline } from "./types.js";

export interface BatchOptions {
  inboxDir: string;
  ledgerPath?: string;
  saveToDesktopOnFinish?: boolean;
  burnCaptions?: boolean;
  concurrency?: number;
  /** Injected in tests so batch logic never calls paid APIs. */
  produce?: (args: {
    outline: Outline;
    jobId: string;
    saveToDesktopOnFinish?: boolean;
    burnCaptions?: boolean;
  }) => Promise<ProduceResult>;
}

export interface BatchSummary {
  produced: string[];
  /** Watermarked test runs. The real video still has to be made. */
  tested: string[];
  skipped: string[];
  failed: { jobId: string; outlinePath: string; error: string }[];
}

export async function runBatch(opts: BatchOptions): Promise<BatchSummary> {
  const concurrency = parseConcurrency(opts.concurrency ?? 1);

  if (!existsSync(opts.inboxDir)) {
    await mkdir(opts.inboxDir, { recursive: true });
  }

  // Check composition tools once, before any outline spends API credits.
  if (!opts.produce) {
    await assertMediaTools();
  }

  const ledgerPath = opts.ledgerPath ?? path.join(config.WORK_DIR, "ledger.json");
  const ledger = new Ledger(ledgerPath);
  await ledger.load();

  const files = (await readdir(opts.inboxDir))
    .filter((f) => f.endsWith(".json"))
    .map((f) => path.join(opts.inboxDir, f))
    .sort();

  log(`batch: ${files.length} outline(s) in ${opts.inboxDir}`);
  const summary: BatchSummary = { produced: [], tested: [], skipped: [], failed: [] };
  const produce = opts.produce ?? produceVideo;

  const queue = [...files];
  const workers: Promise<void>[] = [];
  for (let i = 0; i < concurrency; i++) {
    workers.push(worker());
  }
  await Promise.all(workers);
  return summary;

  async function worker(): Promise<void> {
    while (queue.length > 0) {
      const outlinePath = queue.shift();
      if (!outlinePath) return;
      await processOne(outlinePath);
    }
  }

  async function processOne(outlinePath: string): Promise<void> {
    const raw = await readFile(outlinePath, "utf8");
    const hash = createHash("sha256").update(raw).digest("hex").slice(0, 16);
    const outline = Outline.parse(JSON.parse(raw));
    const jobId = `${slug(outline.title)}__${hash}`;
    const startedAt = new Date().toISOString();

    const claim = await ledger.claim(
      {
        jobId,
        outlinePath,
        outlineHash: hash,
        status: "running",
        startedAt,
      },
      { skipIfTest: isSynthesiaConfigured() && config.SYNTHESIA_TEST_MODE },
    );

    if (!claim.claimed) {
      if (claim.reason === "done") {
        log(`skip ${path.basename(outlinePath)} -> already done as ${claim.prior.jobId}`);
      } else if (claim.reason === "test") {
        log(
          `skip ${path.basename(outlinePath)} -> already tested. Set SYNTHESIA_TEST_MODE=false to make the real video`,
        );
      } else {
        log(
          `skip ${path.basename(outlinePath)} -> already running as ${claim.prior.jobId}`,
        );
      }
      summary.skipped.push(outlinePath);
      return;
    }

    try {
      const result = await produce({
        outline,
        jobId,
        saveToDesktopOnFinish: opts.saveToDesktopOnFinish,
        burnCaptions: opts.burnCaptions,
      });
      await ledger.upsert({
        jobId,
        outlinePath,
        outlineHash: hash,
        status: result.isTest ? "test" : "done",
        startedAt,
        finishedAt: new Date().toISOString(),
        finalVideoPath: result.finalVideoPath,
        desktopPath: result.desktopPath,
      });
      (result.isTest ? summary.tested : summary.produced).push(jobId);
      log(`${result.isTest ? "tested" : "done"} ${jobId}`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      await ledger.upsert({
        jobId,
        outlinePath,
        outlineHash: hash,
        status: "failed",
        startedAt,
        finishedAt: new Date().toISOString(),
        error: msg,
      });
      summary.failed.push({ jobId, outlinePath, error: msg });
      log(`fail ${jobId}: ${msg}`);
    }
  }
}

export function outlineJobId(title: string, hash: string): string {
  return `${slug(title)}__${hash}`;
}

function slug(s: string): string {
  const cleaned = s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  return cleaned.length > 0 ? cleaned : "untitled";
}

function log(msg: string): void {
  process.stdout.write(`${msg}\n`);
}
