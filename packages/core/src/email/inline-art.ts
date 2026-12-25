import { brandFile } from "../brand/files";
import { brand } from "../brand/identity";
import { EMAIL_ART } from "./art";

/**
 * The pictures an email shows, carried inside the message itself. A picture
 * fetched from the web makes mail apps ask "show images?" first, and tells a
 * server when the email was opened; one that came with the message does neither.
 */

type ArtName = keyof typeof EMAIL_ART;

const contentId = (name: ArtName) => `${name}@wonderhome`;

/** What an `<img src>` says to show a picture that travels with the message. */
export function inlineArtUrl(name: ArtName): string {
  return `cid:${contentId(name)}`;
}

/** The same, with the mark drawn from the brand staff saved (Platform admin → Branding); the product's own when none is saved or it can't be read. */
export async function brandedArtOf(html: string) {
  const parts = inlineArtOf(html);
  const saved = brand().saved.files ? await brandFile("mark-email.png") : null;
  return saved ? parts.map((part) => (part.cid === contentId("mark") ? { ...part, content: saved } : part)) : parts;
}

/** The pictures `html` shows, as the parts the mail server sends beside it: only those it uses. */
export function inlineArtOf(html: string) {
  return (Object.keys(EMAIL_ART) as ArtName[])
    .filter((name) => html.includes(`"${inlineArtUrl(name)}"`))
    .map((name) => ({ filename: `${name}.png`, content: Buffer.from(EMAIL_ART[name], "base64"), contentType: "image/png", cid: contentId(name), contentDisposition: "inline" as const }));
}
