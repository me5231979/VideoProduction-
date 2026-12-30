import { createWriteStream } from "node:fs";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { request } from "undici";

const RETRYABLE = new Set([429, 500, 502, 503, 504]);

export function truncateErrorText(text: string, max = 500): string {
  const compact = text.replace(/\s+/g, " ").trim();
  if (compact.length <= max) return compact;
  return `${compact.slice(0, max)}…`;
}

export async function requestWithRetry(
  url: string,
  opts: {
    method?: "GET" | "POST";
    headers?: Record<string, string>;
    body?: string;
    retries?: number;
  } = {},
): Promise<{ statusCode: number; body: Awaited<ReturnType<typeof request>>["body"] }> {
  const retries = opts.retries ?? 3;
  let lastError: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const res = await request(url, {
        method: opts.method ?? "GET",
        headers: opts.headers,
        body: opts.body,
        headersTimeout: 30_000,
        bodyTimeout: 120_000,
      });
      if (RETRYABLE.has(res.statusCode) && attempt < retries) {
        await res.body.dump();
        await sleep(250 * 2 ** attempt);
        continue;
      }
      return { statusCode: res.statusCode, body: res.body };
    } catch (err) {
      lastError = err;
      if (attempt >= retries) break;
      await sleep(250 * 2 ** attempt);
    }
  }
  throw lastError instanceof Error
    ? lastError
    : new Error(`Request failed: ${String(lastError)}`);
}

export async function downloadToFile(url: string, destPath: string): Promise<string> {
  await mkdir(path.dirname(destPath), { recursive: true });
  const res = await requestWithRetry(url, { method: "GET" });
  if (res.statusCode >= 400) {
    await res.body.dump();
    throw new Error(`Download failed: ${res.statusCode}`);
  }
  await pipeline(res.body, createWriteStream(destPath));
  return destPath;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
