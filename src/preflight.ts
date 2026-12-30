import { existsSync } from "node:fs";
import { isSynthesiaConfigured, requireKey } from "./config.js";
import type { Script } from "./types.js";

export function scriptNeedsElevenLabs(script: Script): boolean {
  return script.scenes.some(
    (s) => s.kind === "screen_capture" || s.kind === "broll",
  );
}

export function scriptNeedsSynthesia(script: Script): boolean {
  return script.scenes.some((s) => s.kind === "avatar");
}

/**
 * Check everything a render will need before any paid provider call.
 * Media binaries are checked separately so a missing ffprobe fails first.
 */
export function assertScriptReadyToRender(script: Script): void {
  const missingAssets: string[] = [];
  const missingFiles: string[] = [];

  for (const scene of script.scenes) {
    if (scene.kind === "avatar" && !isSynthesiaConfigured()) {
      throw new Error(
        `Scene ${scene.id} is an avatar scene, but Synthesia is not enabled. ` +
          `Set SYNTHESIA_ENABLED=true and SYNTHESIA_API_KEY, or edit the script to use title_card, screen_capture, or broll scenes.`,
      );
    }
    if (scene.kind === "screen_capture" || scene.kind === "broll") {
      if (!scene.assetPath) {
        missingAssets.push(`${scene.id} (${scene.kind})`);
      } else if (!existsSync(scene.assetPath)) {
        missingFiles.push(`${scene.id}: ${scene.assetPath}`);
      }
    }
  }

  if (missingAssets.length > 0) {
    throw new Error(
      `These scenes need assetPath pointing to a local MP4 before rendering: ${missingAssets.join(", ")}. ` +
        `Hand-edit work/<jobId>/script.json and re-run; batch reuses that file.`,
    );
  }
  if (missingFiles.length > 0) {
    throw new Error(`Scene asset files were not found: ${missingFiles.join("; ")}`);
  }

  if (scriptNeedsElevenLabs(script)) {
    requireKey("ELEVENLABS_API_KEY");
  }
  if (scriptNeedsSynthesia(script)) {
    requireKey("SYNTHESIA_API_KEY");
  }
}
