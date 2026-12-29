"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { adminClientFor, adminGrant } from "@wonderhome/core/db/admin-context";
import { FEEDBACK_MAX, FEEDBACK_STATUSES } from "@wonderhome/core/feedback/feedback";
import { answerFeedback } from "@wonderhome/core/feedback/repository";
import { saveFeedbackOpen, saveFeedbackTickets } from "@wonderhome/core/platform/settings";

import { formText, formUuid } from "../../_lib/form-input";
import { platformStaff } from "../../_lib/platform-staff";

export type AnswerState = { tone: "info" | "risk"; message: string } | null;

/** Sets where a piece of feedback stands and what the team says back (story 16-015). Its writer sees both. */
export async function answerFeedbackAction(_previous: AnswerState, formData: FormData): Promise<AnswerState> {
  const staff = await platformStaff("feedback.manage");
  if (!staff) return { tone: "risk", message: "Only platform staff can answer feedback." };
  const id = formUuid(formData, "id");
  const status = z.enum(FEEDBACK_STATUSES).safeParse(formData.get("status"));
  if (!id || !status.success) return { tone: "risk", message: "That couldn't be saved. Reload the page and try again." };
  // Browsers post each line break as two characters; count it as the one that was typed.
  const typed = formText(formData, "reply", FEEDBACK_MAX * 2)?.replace(/\r\n?/g, "\n") ?? null;
  if (typed === null || typed.length > FEEDBACK_MAX) return { tone: "risk", message: "Keep the reply under 2,000 characters." };

  try {
    const admin = adminClientFor(adminGrant.platformAdmin(staff, "answer a piece of feedback"));
    const saved = await answerFeedback(admin, staff, { id, status: status.data, reply: typed || null });
    if (!saved) return { tone: "risk", message: "This was removed by the person who sent it." };
  } catch {
    return { tone: "risk", message: "That couldn't be saved. Try again." };
  }
  revalidatePath("/platform-admin/feedback");
  revalidatePath("/platform-admin");
  return { tone: "info", message: "Saved. They see this under Feedback / complaints." };
}

/** Turns Send feedback on or off for everyone (owner, 2026-12-25). The change is audited in the database. */
export async function setFeedbackOpenAction(open: boolean): Promise<AnswerState> {
  const staff = await platformStaff("settings.manage");
  if (!staff) return { tone: "risk", message: "Only an owner or operator can change this." };
  if (!z.boolean().safeParse(open).success) return { tone: "risk", message: "That couldn't be saved. Reload the page and try again." };
  const saved = await saveFeedbackOpen(adminClientFor(adminGrant.platformAdmin(staff, "turn Send feedback on or off")), staff.profileId, open);
  if (!saved) return { tone: "risk", message: "That couldn't be saved. Try again." };
  revalidatePath("/platform-admin/feedback");
  return { tone: "info", message: open ? "On. People see Feedback / complaints again within a minute." : "Off. Feedback / complaints disappears for everyone within a minute." };
}

/** Turns customer tickets in the WonderApps portal on or off (owner, 2026-12-29). Audited like the switch above. */
export async function setFeedbackTicketsAction(on: boolean): Promise<AnswerState> {
  const staff = await platformStaff("settings.manage");
  if (!staff) return { tone: "risk", message: "Only an owner or operator can change this." };
  if (!z.boolean().safeParse(on).success) return { tone: "risk", message: "That couldn't be saved. Reload the page and try again." };
  const saved = await saveFeedbackTickets(adminClientFor(adminGrant.platformAdmin(staff, "turn customer tickets on or off")), staff.profileId, on);
  if (!saved) return { tone: "risk", message: "That couldn't be saved. Try again." };
  revalidatePath("/platform-admin/feedback");
  return { tone: "info", message: on ? "On. Each new message also becomes a ticket." : "Off. New messages stay here only." };
}
