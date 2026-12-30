import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { existsSync } from "node:fs";

export interface LedgerEntry {
  jobId: string;
  outlinePath: string;
  outlineHash: string;
  status: "pending" | "running" | "test" | "done" | "failed";
  startedAt: string;
  finishedAt?: string;
  finalVideoPath?: string;
  desktopPath?: string;
  error?: string;
}

export type ClaimResult =
  | { claimed: true }
  | {
      claimed: false;
      reason: "done" | "test" | "in_progress";
      prior: LedgerEntry;
    };

export class Ledger {
  private entries: Record<string, LedgerEntry> = {};
  /** Serializes reads that decide a claim and every write of the JSON file. */
  private chain: Promise<unknown> = Promise.resolve();

  constructor(private readonly filePath: string) {}

  async load(): Promise<void> {
    if (!existsSync(this.filePath)) {
      this.entries = {};
      return;
    }
    const raw = await readFile(this.filePath, "utf8");
    this.entries = JSON.parse(raw) as Record<string, LedgerEntry>;
  }

  async save(): Promise<void> {
    await this.withLock(() => this.writeUnlocked());
  }

  get(jobId: string): LedgerEntry | undefined {
    return this.entries[jobId];
  }

  /** The finished video for this outline, or with "test", the finished test run. */
  findByHash(hash: string, status: "done" | "test" = "done"): LedgerEntry | undefined {
    return Object.values(this.entries).find(
      (e) => e.outlineHash === hash && e.status === status,
    );
  }

  findRunningByHash(hash: string): LedgerEntry | undefined {
    return Object.values(this.entries).find(
      (e) => e.outlineHash === hash && e.status === "running",
    );
  }

  /**
   * Atomically reserve this outline hash so two concurrent workers cannot
   * both start the same job. Callers that lose the claim skip the file.
   */
  async claim(
    entry: LedgerEntry,
    opts: { skipIfTest?: boolean } = {},
  ): Promise<ClaimResult> {
    return this.withLock(async () => {
      const done = this.findByHash(entry.outlineHash, "done");
      if (done) return { claimed: false, reason: "done", prior: done };

      if (opts.skipIfTest) {
        const tested = this.findByHash(entry.outlineHash, "test");
        if (tested) return { claimed: false, reason: "test", prior: tested };
      }

      const running = this.findRunningByHash(entry.outlineHash);
      if (running) return { claimed: false, reason: "in_progress", prior: running };

      this.entries[entry.jobId] = entry;
      await this.writeUnlocked();
      return { claimed: true };
    });
  }

  async upsert(entry: LedgerEntry): Promise<void> {
    await this.withLock(async () => {
      this.entries[entry.jobId] = entry;
      await this.writeUnlocked();
    });
  }

  list(): LedgerEntry[] {
    return Object.values(this.entries).sort((a, b) =>
      a.startedAt.localeCompare(b.startedAt),
    );
  }

  private withLock<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.chain.then(fn, fn);
    this.chain = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  private async writeUnlocked(): Promise<void> {
    await mkdir(path.dirname(this.filePath), { recursive: true });
    const tmp = path.join(
      path.dirname(this.filePath),
      `.${path.basename(this.filePath)}.${process.pid}.${randomUUID()}.tmp`,
    );
    const payload = JSON.stringify(this.entries, null, 2);
    await writeFile(tmp, payload);
    try {
      await rename(tmp, this.filePath);
    } catch {
      // Windows cannot rename over an existing file. Writes are already
      // serialized, so replacing the destination is safe here.
      await rm(this.filePath, { force: true });
      await rename(tmp, this.filePath);
    }
  }
}
