/**
 * Responsibilities set up for one child or one pet carry that name in their
 * key: `school.homework_done.asmi`, `pets.fed.rowdy`. Setup writes them and
 * reminders look them up (02-012), so both read the shape from here.
 */

/** A key-safe slug of a name: "Aarav" → "aarav". */
export function nameSlug(name: string): string {
  const slug = name.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
  return (/^[a-z]/.test(slug) ? slug : `p_${slug}`).slice(0, 20) || "p";
}

/** The name in the keys: the one before the first rename, which the database keeps (02-013), so a rename loses nothing. */
export const keyName = (named: { name: string; setupName?: string | null }): string => named.setupName ?? named.name;

export function ownOutcomeKey(base: string, name: string): string {
  return `${base}.${nameSlug(name)}`.slice(0, 61);
}

/**
 * Each child's (or pet's) slug by id. Two whose names make the same slug —
 * the same name, or two names with no Latin letters — get none: the entry
 * cannot say which of them it is about, so the shared one answers for both.
 */
export function ownSlugs(named: readonly { id: string; name: string; setupName?: string | null }[]): ReadonlyMap<string, string> {
  const slugs = named.map((one) => [one.id, nameSlug(keyName(one))] as const);
  return new Map(slugs.filter(([, slug]) => slugs.filter(([, other]) => other === slug).length === 1));
}

/** The keys in order, each with the child's or pet's own version of it first. */
export function withOwnKeys(keys: readonly string[], slug: string | null | undefined): readonly string[] {
  return slug ? keys.flatMap((key) => [`${key}.${slug}`, key]) : keys;
}
