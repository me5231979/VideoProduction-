import { config as loadEnv } from "dotenv";
import { z } from "zod";

loadEnv();

const optionalKey = z.preprocess(
  (v) => (typeof v === "string" && v.trim().length === 0 ? undefined : v),
  z.string().min(1).optional(),
);

const Env = z.object({
  ANTHROPIC_API_KEY: optionalKey,
  ANTHROPIC_MODEL: z.string().default("claude-sonnet-4-6"),

  SYNTHESIA_API_KEY: optionalKey,
  SYNTHESIA_DEFAULT_AVATAR: z.string().default("anna_costume1_cameraA"),
  SYNTHESIA_DEFAULT_BACKGROUND: z.string().default("off_white"),
  // Off unless the operator opts in. A leftover API key must not spend credits.
  SYNTHESIA_ENABLED: z
    .string()
    .default("false")
    .transform((v) => v.trim().toLowerCase() === "true"),
  SYNTHESIA_TEST_MODE: z
    .string()
    .default("true")
    // Only a plain "false" spends credits. A typo or a stray space stays a test.
    .transform((v) => v.trim().toLowerCase() !== "false"),

  ELEVENLABS_API_KEY: optionalKey,
  ELEVENLABS_VOICE_ID: z.string().default("21m00Tcm4TlvDq8ikWAM"),
  ELEVENLABS_MODEL_ID: z.string().default("eleven_multilingual_v2"),

  DESKTOP_DIR: z.string().default(""),

  WORK_DIR: z.string().default("./work"),
  OUTPUT_DIR: z.string().default("./output"),
});

export type AppConfig = z.infer<typeof Env>;

export const config: AppConfig = Env.parse(process.env);

export function requireKey(name: keyof AppConfig): string {
  const value = config[name];
  if (typeof value !== "string" || value.length === 0) {
    throw new Error(
      `Missing required env var ${name}. Set it in .env (see .env.example).`,
    );
  }
  return value;
}

/** True only when the operator opted in and supplied a key. */
export function isSynthesiaConfigured(): boolean {
  return config.SYNTHESIA_ENABLED && Boolean(config.SYNTHESIA_API_KEY);
}

export function requireSynthesia(): string {
  if (!config.SYNTHESIA_ENABLED) {
    throw new Error(
      "Synthesia is disabled. Set SYNTHESIA_ENABLED=true and SYNTHESIA_API_KEY to render avatar scenes.",
    );
  }
  return requireKey("SYNTHESIA_API_KEY");
}
