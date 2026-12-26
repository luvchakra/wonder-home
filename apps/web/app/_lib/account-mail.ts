import "server-only";

import { after } from "next/server";

import { accountMail, type AccountEvent } from "@wonderhome/core/email/auth-email";
import { platformMailer, sendPersistently, singleRecipient } from "@wonderhome/core/email/mailer";
import type { Translate } from "@wonderhome/core/i18n/translate";
import { siteOrigin } from "@wonderhome/core/notifications/email";
import { log } from "@wonderhome/core/observability/logger";
import { settledSettingsEnv } from "@wonderhome/core/platform/settings/runtime-env";

/**
 * Tells a person what just happened to their account, at its own address and
 * after the answer has gone. What they asked for is already done, so an email
 * that can't be sent is logged by the mailer and stops nothing.
 */
export function tellAccount(email: string, event: AccountEvent, reader: { t: Translate; lang: string }): void {
  const to = singleRecipient(email);
  if (!to) return;
  after(async () => {
    try {
      const mailer = platformMailer(await settledSettingsEnv());
      if (mailer) await sendPersistently(mailer, accountMail(to, event, reader, siteOrigin()));
    } catch (thrown) {
      log.warn("account email not sent", { event: event.kind, reason: thrown instanceof Error ? thrown.name : "unknown", allow: ["event", "reason"] });
    }
  });
}
