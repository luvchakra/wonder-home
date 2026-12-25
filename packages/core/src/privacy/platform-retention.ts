import { runtimeEnv, settingsStoreState, type Env, type SettingsStoreState } from "../platform/settings/runtime-env";
import { parseRetentionWindow, type RetentionWindow } from "./retention-window-repository";

/**
 * What is kept for a time staff set, the same for every household (story
 * 15-017; the owner, 2026-12-25: two months for WhatsApp messages, a year for
 * feedback, both set in Platform admin → Configuration → Old data).
 *
 * The nightly cleanup (`cleanup-platform.ts`) and the Privacy Centre's list
 * read the same number here, so the screen never promises another time.
 */
export const PLATFORM_RETENTION = {
  whatsapp: { setting: "WONDERHOME_WHATSAPP_RETENTION_DAYS", defaultDays: 60, table: "whatsapp_messages", ageColumn: "received_at" },
  feedback: { setting: "WONDERHOME_FEEDBACK_RETENTION_DAYS", defaultDays: 365, table: "app_feedback", ageColumn: "created_at" },
} as const;

export type PlatformRetentionKey = keyof typeof PLATFORM_RETENTION;

/**
 * The time in force. A value that is not a sensible number reads as null, and
 * nothing is deleted; `ok` is false while this server has not managed to read
 * the saved settings, since staff may have chosen longer.
 */
export function platformRetention(key: PlatformRetentionKey, env: Env = runtimeEnv(), store: SettingsStoreState = settingsStoreState()): RetentionWindow {
  const { setting, defaultDays } = PLATFORM_RETENTION[key];
  const saved = env[setting]?.trim();
  return { days: saved ? parseRetentionWindow({ days: Number(saved) }) : defaultDays, ok: store !== "not_loaded" };
}
