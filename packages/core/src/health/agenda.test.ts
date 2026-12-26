import { describe, expect, it } from "vitest";

import { healthAppointmentsAgenda, healthCheckupsAgenda, healthRecordsAgenda, RECENT_LIMIT } from "./agenda";
import type { HealthAppointment } from "./appointments";
import type { HealthCheckup } from "./checkups";
import type { HealthRecord } from "./records";

const today = new Date("2026-12-26T00:00:00Z");
const nameOf = () => "Asha";
const checkup = (id: string, over: Partial<HealthCheckup>) => ({ id, memberId: "m", label: "Dental cleaning", checkupType: "dentist", nextDueOn: "2027-06-01", lastCompletedOn: null, status: "active", createdAt: "2026-12-01T00:00:00Z", ...over }) as HealthCheckup;

describe("every health entry can be reached (HOME-66)", () => {
  it("keeps a checkup months away in its own list, with its year", () => {
    const agenda = healthCheckupsAgenda([checkup("far", {}), checkup("soon", { nextDueOn: "2027-01-02" }), checkup("late", { nextDueOn: "2026-12-01" })], nameOf, today);
    expect(agenda.later.map((item) => item.subjectKey)).toEqual(["checkup.far"]);
    expect(agenda.later[0]!.reason).toContain("1 Jun 2027");
    expect(agenda.comingUp).toHaveLength(1);
    expect(agenda.needsAttention).toHaveLength(1);
  });

  it("shows a removed checkup that was never done, so it can be brought back", () => {
    const agenda = healthCheckupsAgenda([checkup("gone", { status: "dismissed" })], nameOf, today);
    expect(agenda.recent.map((item) => item.reason)).toEqual(["Dental cleaning. Removed."]);
    expect(agenda.later).toEqual([]);
  });

  it("holds the latest few until everything is asked for", () => {
    const records = Array.from({ length: 8 }, (_, i) => ({ id: `r${i}`, memberId: "m", label: `Report ${i}`, recordType: "lab_result", documentDate: null, status: "active" }) as HealthRecord);
    expect(healthRecordsAgenda(records, nameOf)).toHaveLength(RECENT_LIMIT);
    expect(healthRecordsAgenda(records, nameOf, Infinity)).toHaveLength(8);
  });

  it("puts the newest visit first, not the oldest", () => {
    const visits = Array.from({ length: 7 }, (_, i) => ({ id: `a${i}`, memberId: "m", appointmentType: "doctor", status: "completed", startsAt: `2026-0${i + 1}-01T05:00:00.000Z` }) as HealthAppointment);
    expect(healthAppointmentsAgenda(visits, nameOf, "UTC").recent.map((item) => item.subjectKey)).toEqual(["appointment.a6", "appointment.a5", "appointment.a4", "appointment.a3", "appointment.a2"]);
  });
});
