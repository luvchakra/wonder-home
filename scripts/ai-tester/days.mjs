/** Days counted from today on the family's clock (India), so a scenario reads the same on any day it runs. */
const ZONE = "Asia/Kolkata";
const parts = (date, options) => new Intl.DateTimeFormat("en-GB", { timeZone: ZONE, ...options }).format(date);

export function localDate(date) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: ZONE }).format(date);
}

export function localTime(date) {
  return parts(date, { hour: "2-digit", minute: "2-digit", hour12: false });
}

export function day(offset, now = new Date()) {
  const noon = new Date(`${localDate(now)}T12:00:00+05:30`);
  noon.setUTCDate(noon.getUTCDate() + offset);
  const iso = localDate(noon);
  return {
    iso,
    /** "29 December" */
    said: parts(noon, { day: "numeric", month: "long" }),
    /** "29 December 2026" */
    full: parts(noon, { day: "numeric", month: "long", year: "numeric" }),
    /** "Tuesday" */
    weekday: parts(noon, { weekday: "long" }),
    /** "29/12/2026" */
    digits: parts(noon, { day: "2-digit", month: "2-digit", year: "numeric" }),
    at: (time) => new Date(`${iso}T${time}:00+05:30`).toISOString(),
  };
}

/** The day "tomorrow" (1) or "the day after tomorrow" (2) means when it is said: before 4am, WonderHome takes "tomorrow" as the day just begun. */
export function spokenDay(ahead, now = new Date()) {
  const hour = Number(new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", hour: "2-digit", hourCycle: "h23" }).format(now));
  return day(hour < 4 ? ahead - 1 : ahead, now);
}
