"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { may } from "@wonderhome/core/billing/repository";
import { toErrorBody } from "@wonderhome/core/api/errors";
import { createClient } from "@wonderhome/core/db/server";
import {
  APPOINTMENT_STATUSES,
  APPOINTMENT_TYPES,
  createAppointment,
  rescheduleAppointment,
  setAppointmentStatus,
  updateAppointment,
} from "@wonderhome/core/health/appointments";
import { syncCheckupForAppointment } from "@wonderhome/core/health/checkups";
import { PRIVACY_SCOPES } from "@wonderhome/core/health/repository";
import { requireMembership } from "@wonderhome/core/identity/households";
import { householdInstant } from "@wonderhome/core/school/times";

import { editedText } from "../_lib/form-text";
import type { ActionState } from "./actions";
import { applyHealthSharing, sharingNotSaved } from "./health-sharing";

/** Booking, confirming, completing, cancelling and rescheduling a health appointment (story 21-002). */
const createSchema = z.object({
  householdId: z.uuid(),
  memberId: z.uuid(),
  memberDisplayName: z.string().trim().min(1).max(160),
  appointmentType: z.enum(APPOINTMENT_TYPES),
  privacyScope: z.enum(PRIVACY_SCOPES),
  startsAt: z.string().min(1),
  endsAt: z.string().optional(),
  provider: z.string().trim().max(200).optional(),
  facility: z.string().trim().max(200).optional(),
  location: z.string().trim().max(200).optional(),
  preparationNotes: z.string().trim().max(1000).optional(),
  notes: z.string().trim().max(1000).optional(),
  remindAdvance: z.enum(["true", "false"]).optional(),
  remindPreparation: z.enum(["true", "false"]).optional(),
  remindDayOf: z.enum(["true", "false"]).optional(),
  calendarSync: z.enum(["true", "false"]).optional(),
  checkupId: z.uuid().optional(),
});

function readForm(formData: FormData) {
  return {
    householdId: formData.get("householdId"),
    memberId: formData.get("memberId"),
    memberDisplayName: formData.get("memberDisplayName"),
    appointmentType: formData.get("appointmentType"),
    privacyScope: formData.get("privacyScope"),
    startsAt: formData.get("startsAt"),
    endsAt: formData.get("endsAt") || undefined,
    provider: formData.get("provider") || undefined,
    facility: formData.get("facility") || undefined,
    location: formData.get("location") || undefined,
    preparationNotes: formData.get("preparationNotes") || undefined,
    notes: formData.get("notes") || undefined,
    remindAdvance: formData.get("remindAdvance") || undefined,
    remindPreparation: formData.get("remindPreparation") || undefined,
    remindDayOf: formData.get("remindDayOf") || undefined,
    calendarSync: formData.get("calendarSync") || undefined,
    checkupId: formData.get("checkupId") || undefined,
  };
}

const FRIENDLY_FIELD_ERROR: Record<string, string> = {
  startsAt: "Choose when this starts.",
  memberDisplayName: "Choose who this is for.",
};

export async function createAppointmentAction(_previous: ActionState, formData: FormData): Promise<ActionState> {
  const parsed = createSchema.safeParse(readForm(formData));
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const field = issue ? String(issue.path[0] ?? "") : "";
    return { error: (field && FRIENDLY_FIELD_ERROR[field]) || issue?.message || "Please check the details above." };
  }

  try {
    const supabase = await createClient();
    const membership = await requireMembership(supabase, parsed.data.householdId);

    const entitlement = await may(supabase, parsed.data.householdId, "health.tracking");
    if (!entitlement.allowed) return { error: entitlement.reason };

    // The form's times are the household's wall clock, not the server's.
    const zone = membership.household.timezone;
    const startsAt = householdInstant(parsed.data.startsAt, zone);
    const endsAt = parsed.data.endsAt ? (householdInstant(parsed.data.endsAt, zone) ?? undefined) : undefined;
    if (!startsAt) return { error: "Those times did not make sense." };

    const result = await createAppointment(supabase, { householdId: parsed.data.householdId, memberId: membership.memberId }, {
      memberId: parsed.data.memberId,
      memberDisplayName: parsed.data.memberDisplayName,
      appointmentType: parsed.data.appointmentType,
      privacyScope: parsed.data.privacyScope,
      startsAt,
      endsAt,
      provider: parsed.data.provider,
      facility: parsed.data.facility,
      location: parsed.data.location,
      preparationNotes: parsed.data.preparationNotes,
      notes: parsed.data.notes,
      remindAdvance: parsed.data.remindAdvance === "true",
      remindPreparation: parsed.data.remindPreparation === "true",
      remindDayOf: parsed.data.remindDayOf !== "false",
      checkupId: parsed.data.checkupId,
      calendarSync: parsed.data.calendarSync === "true",
    });

    const sharing = await applyHealthSharing(supabase, { householdId: parsed.data.householdId, memberId: membership.memberId }, formData, { subjectMemberId: parsed.data.memberId, privacyScope: parsed.data.privacyScope });

    revalidatePath("/health");

    const warnings: string[] = [];
    if (sharing) warnings.push(sharingNotSaved(sharing));
    if (result.duplicateOf) warnings.push("This looks similar to one already on the list — booked anyway, since a real follow-up does happen.");
    if (result.conflicts.length > 0) warnings.push(`${result.conflicts.length === 1 ? "Something else is" : "Some things are"} booked at the same time.`);

    return { notice: warnings.length ? `Booked. ${warnings.join(" ")}` : "Booked." };
  } catch (thrown) {
    return { error: toErrorBody(thrown, "health-appointments").body.error.message };
  }
}

const statusSchema = z.object({
  householdId: z.uuid(),
  appointmentId: z.uuid(),
  status: z.enum(APPOINTMENT_STATUSES.filter((status) => status !== "rescheduled") as [string, ...string[]]),
});

export async function setAppointmentStatusAction(_previous: ActionState, formData: FormData): Promise<ActionState> {
  const parsed = statusSchema.safeParse({
    householdId: formData.get("householdId"),
    appointmentId: formData.get("appointmentId"),
    status: formData.get("status"),
  });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Please check the details above." };

  try {
    const supabase = await createClient();
    const membership = await requireMembership(supabase, parsed.data.householdId);
    const actor = { householdId: parsed.data.householdId, memberId: membership.memberId };

    const appointment = await setAppointmentStatus(
      supabase,
      actor,
      parsed.data.appointmentId,
      parsed.data.status as Exclude<(typeof APPOINTMENT_STATUSES)[number], "rescheduled">,
    );
    await syncCheckupForAppointment(supabase, actor, appointment, membership.household.timezone);

    revalidatePath("/health");
    return { notice: "Saved." };
  } catch (thrown) {
    return { error: toErrorBody(thrown, "health-appointments").body.error.message };
  }
}

const words = (max: number) => z.string().trim().max(max).nullable().optional();

const updateSchema = z.object({
  householdId: z.uuid(),
  appointmentId: z.uuid(),
  memberDisplayName: z.string().trim().min(1).max(160),
  startsAt: z.string().min(1),
  endsAt: z.string().optional(),
  /** What the sheet opened with, so only a time that was changed moves the appointment. */
  startedAt: z.string(),
  endedAt: z.string().optional(),
  privacyScope: z.enum(PRIVACY_SCOPES),
  provider: words(200),
  facility: words(200),
  location: words(200),
  preparationNotes: words(1000),
  notes: words(1000),
  remindAdvance: z.enum(["true", "false"]),
  remindPreparation: z.enum(["true", "false"]),
  remindDayOf: z.enum(["true", "false"]),
});

/** Everything about an appointment from its one edit sheet (HOME-65); a new time also moves it, its reminders and its calendar entry. */
export async function updateAppointmentAction(_previous: ActionState, formData: FormData): Promise<ActionState> {
  const parsed = updateSchema.safeParse({
    householdId: formData.get("householdId"),
    appointmentId: formData.get("appointmentId"),
    memberDisplayName: formData.get("memberDisplayName"),
    startsAt: formData.get("startsAt"),
    endsAt: formData.get("endsAt") || undefined,
    startedAt: formData.get("startedAt"),
    endedAt: formData.get("endedAt") || undefined,
    privacyScope: formData.get("privacyScope"),
    provider: editedText(formData, "provider"),
    facility: editedText(formData, "facility"),
    location: editedText(formData, "location"),
    preparationNotes: editedText(formData, "preparationNotes"),
    notes: editedText(formData, "notes"),
    remindAdvance: formData.get("remindAdvance"),
    remindPreparation: formData.get("remindPreparation"),
    remindDayOf: formData.get("remindDayOf"),
  });
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return { error: FRIENDLY_FIELD_ERROR[String(issue?.path[0] ?? "")] ?? issue?.message ?? "Please check the details above." };
  }
  const input = parsed.data;

  try {
    const supabase = await createClient();
    const membership = await requireMembership(supabase, input.householdId);
    const actor = { householdId: input.householdId, memberId: membership.memberId };
    const zone = membership.household.timezone;
    const moved = input.startsAt !== input.startedAt || (input.endsAt ?? "") !== (input.endedAt ?? "");
    const startsAt = householdInstant(input.startsAt, zone);
    const endsAt = input.endsAt ? householdInstant(input.endsAt, zone) : null;
    if (moved && (!startsAt || (input.endsAt && !endsAt))) return { error: "Those times did not make sense." };
    // Moving only the start keeps the visit's own length, so the end it had is not compared with the new start.
    const endMoved = (input.endsAt ?? "") !== (input.endedAt ?? "");
    if (moved && endMoved && endsAt && startsAt && endsAt <= startsAt) return { error: "It has to end after it starts." };

    const appointment = await updateAppointment(supabase, actor, input.appointmentId, {
      provider: input.provider,
      facility: input.facility,
      location: input.location,
      preparationNotes: input.preparationNotes,
      notes: input.notes,
      privacyScope: input.privacyScope,
      remindAdvance: input.remindAdvance === "true",
      remindPreparation: input.remindPreparation === "true",
      remindDayOf: input.remindDayOf === "true",
    });
    const sharing = await applyHealthSharing(supabase, actor, formData, { subjectMemberId: appointment.memberId, privacyScope: appointment.privacyScope });

    let clashes = 0;
    if (moved && startsAt) {
      const result = await rescheduleAppointment(supabase, actor, input.appointmentId, {
        memberDisplayName: input.memberDisplayName,
        startsAt,
        ...(endMoved ? { endsAt } : {}),
      });
      clashes = result.conflicts.length;
    }

    revalidatePath("/health");
    revalidatePath("/calendar");
    if (sharing) return { error: sharingNotSaved(sharing) };
    if (clashes > 0) return { notice: `Moved. ${clashes === 1 ? "Something else is" : "Some things are"} booked at the same time.` };
    return {};
  } catch (thrown) {
    return { error: toErrorBody(thrown, "health-appointments").body.error.message };
  }
}
