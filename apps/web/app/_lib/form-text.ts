/**
 * An edit form's own words: the text, null when the person emptied the box,
 * and undefined when the form had no such box. Emptying a note used to read as
 * "not mentioned", so the screen said Saved and the note stayed (HOME-61).
 */
export function editedText(formData: FormData, name: string): string | null | undefined {
  const value = formData.get(name);
  if (typeof value !== "string") return undefined;
  return value.trim() === "" ? null : value;
}
