/**
 * The numbers a safety reply gives (04-037). Each was checked against its
 * official source on 2026-12-24. Check again before changing one: a wrong
 * number here is worse than none.
 *
 * - 112, one emergency number for police, fire and ambulance: Press Information
 *   Bureau, Ministry of Home Affairs and Ministry of Women and Child Development
 *   (pib.gov.in PRID 1933794, 2296048).
 * - 14416, Tele MANAS, free, day and night, 20 languages: Ministry of Health
 *   (pib.gov.in PRID 2063830, 2321522).
 * - 1098, Child Helpline, free, day and night: Ministry of Women and Child
 *   Development (wcd.gov.in home page; pib.gov.in PRID 1933794).
 * - 181, Women Helpline, free, 24 hours: the same ministry (wcd.gov.in home
 *   page; pib.gov.in PRID 2296048).
 * - 1800 116 117, National Poisons Information Centre, AIIMS New Delhi, free,
 *   24 hours, all year (aiims.edu/index.php/en/npic_intro).
 *
 * They work in India only. Elsewhere the reply names no number: it says to call
 * the local emergency number and gives findahelpline.com, the directory the
 * International Association for Suicide Prevention points to
 * (iasp.info/crisis-centres).
 */
export const INDIA_HELPLINES = {
  emergency: "112",
  talk: "14416",
  child: "1098",
  women: "181",
  poison: "1800 116 117",
} as const;

export const HELPLINE_DIRECTORY = "findahelpline.com";
