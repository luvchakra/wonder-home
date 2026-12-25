import { requestPreferences } from "../i18n/request";
import { localMoment } from "../notifications/timing";

/**
 * The household's own date at `now`, as the UTC midnight every dated record is
 * written in: at 2 am in India it is already tomorrow by UTC's count of today.
 */
export function householdDay(now: Date, timeZone: string = requestPreferences().timezone): Date {
  return new Date(`${localMoment(now, timeZone).dateKey}T00:00:00.000Z`);
}
