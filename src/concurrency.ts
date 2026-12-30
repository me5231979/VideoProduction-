/**
 * Parse `--concurrency`. `Number("foo")` is NaN, and a NaN worker count
 * starts zero workers, so a bad flag used to make batch exit successfully
 * without doing any work.
 */
export function parseConcurrency(value: unknown): number {
  if (value === undefined || value === null || value === "") return 1;
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isInteger(n) || n < 1) {
    throw new Error(
      `Invalid --concurrency ${JSON.stringify(value)}. Use a positive integer.`,
    );
  }
  return n;
}
