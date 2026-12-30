/** Same character class as scene ids: these values become path segments. */
export const SAFE_ID = /^[a-z0-9_-]+$/i;

export function assertSafeJobId(jobId: string): string {
  if (!SAFE_ID.test(jobId)) {
    throw new Error(
      `Invalid job id "${jobId}". Use only letters, digits, hyphen, and underscore.`,
    );
  }
  return jobId;
}

export function timestampJobId(now = new Date()): string {
  return now.toISOString().replace(/[:.]/g, "-");
}
