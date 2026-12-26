/* eslint-disable @next/next/no-img-element -- these are drawn into a PNG by the image renderer, not shown on a page */
import "server-only";
import { ImageResponse } from "next/og";

import type { BrandFile } from "@wonderhome/core/brand/files";
import { PRODUCT_NAME, PRODUCT_TAGLINE, type SavedBrand } from "@wonderhome/core/brand/identity";
import { HEART_PATH, HOUSE_PATH, VIEW_BOX } from "@wonderhome/core/brand/mark";
import { brandColors, markStops } from "@wonderhome/core/brand/palette";
import { TEST_BAND_COLOR } from "@wonderhome/core/brand/test-icons";
import { isTestEnvironment } from "@wonderhome/core/platform/environment";

import { FONTS, scriptFonts, type Font } from "../e/[token]/render-invitation";

/**
 * Every picture a saved brand needs, drawn once when it is saved: the icons a
 * browser and a phone ask for, the mark in an email, and the card a shared
 * link shows. The mark is the uploaded logo, or the house in the brand's own
 * colours when there is none. The built-in set is drawn by `npm run brand`.
 */
export async function drawBrandPictures(saved: SavedBrand, logo: Buffer | null): Promise<Partial<Record<BrandFile, Buffer>>> {
  const [regular, bold] = await FONTS;
  const name = saved.name || PRODUCT_NAME;
  const tagline = saved.tagline || PRODUCT_TAGLINE;
  const extra = await scriptFonts(name + tagline);
  const fonts: Font[] = [{ name: "Sora", data: regular, weight: 400, style: "normal" }, { name: "Sora", data: bold, weight: 700, style: "normal" }, ...extra];
  const family = ["Sora", ...extra.map((font) => font.name)].join(", ");
  const { background, ink } = brandColors(saved);
  const picture = (radius: number) => (logo ? `data:image/png;base64,${logo.toString("base64")}` : houseTile(saved, radius));

  const png = async (element: React.ReactElement, width: number, height = width) => Buffer.from(await new ImageResponse(element, { width, height, fonts }).arrayBuffer());
  const test = isTestEnvironment();

  /** An icon: `inset` of the edge kept clear, on white where a phone would otherwise fill in black. */
  const icon = (size: number, { inset = 0, white = false, radius = VIEW_BOX * 0.2237 } = {}) =>
    png(
      <div style={{ width: "100%", height: "100%", display: "flex", alignItems: "center", justifyContent: "center", position: "relative", ...(white ? { background: "#ffffff" } : {}) }}>
        <img src={picture(radius)} alt="" width={Math.round(size * (1 - inset * 2))} height={Math.round(size * (1 - inset * 2))} style={{ objectFit: "contain" }} />
        {test && size > 108 ? (
          <div style={{ position: "absolute", left: 0, right: 0, bottom: 0, height: size * 0.24, background: TEST_BAND_COLOR, color: "#ffffff", display: "flex", alignItems: "center", justifyContent: "center", fontFamily: "Sora", fontWeight: 700, fontSize: size * 0.16 }}>TEST</div>
        ) : null}
      </div>,
      size,
    );

  // The house fills its own tile; an uploaded logo keeps a margin so a phone's rounded corners never cut it.
  const [icon192, icon512, icon180, maskable, email, card] = await Promise.all([
    icon(192),
    icon(512),
    icon(180, logo ? { white: true, inset: 0.08 } : { radius: 0 }),
    icon(512, logo ? { white: true, inset: 0.16 } : { radius: 0 }),
    // Twice the size it is shown at, no more: a larger one puts a paperclip on every email in Gmail's list.
    icon(72),
    png(
      <div style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", background, color: ink, fontFamily: family, padding: 60 }}>
        <img src={picture(VIEW_BOX * 0.2237)} alt="" width={220} height={220} style={{ objectFit: "contain" }} />
        <div style={{ display: "flex", marginTop: 36, fontSize: name.length > 14 ? 72 : 96, fontWeight: 700, textAlign: "center", justifyContent: "center" }}>{name}</div>
        <div style={{ display: "flex", marginTop: 20, fontSize: 34, opacity: 0.75, textAlign: "center", justifyContent: "center" }}>{tagline}</div>
      </div>,
      1200,
      630,
    ),
  ]);
  return {
    ...(logo ? { "logo.png": logo } : {}),
    "icon-192.png": icon192,
    "icon-512.png": icon512,
    "icon-180.png": icon180,
    "icon-maskable-512.png": maskable,
    "mark-email.png": email,
    "share-card.png": card,
  };
}

function houseTile(saved: SavedBrand, radius: number): string {
  const stops = markStops(saved).map((stop) => `<stop offset="${stop.offset}" stop-color="${stop.color}"/>`).join("");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 ${VIEW_BOX} ${VIEW_BOX}"><defs><linearGradient id="t" x1="4" y1="4" x2="60" y2="60" gradientUnits="userSpaceOnUse">${stops}</linearGradient></defs><rect width="${VIEW_BOX}" height="${VIEW_BOX}" rx="${radius}" fill="url(#t)"/><path d="${HOUSE_PATH}" fill="#ffffff"/><path d="${HEART_PATH}" fill="url(#t)"/></svg>`;
  return `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`;
}

/** The largest edge of a kept logo: sharp on every screen it is drawn on, small in an email. */
export const LOGO_EDGE = 512;

/** An uploaded logo, only if it is the square PNG the form sends: signature, size and shape are read from the bytes, never trusted. */
export function checkedLogo(base64: string): Buffer | null {
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(base64) || base64.length > 1_400_000) return null;
  const bytes = Buffer.from(base64, "base64");
  const isPng = bytes.length > 33 && bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) && bytes.toString("latin1", 12, 16) === "IHDR";
  return isPng && bytes.readUInt32BE(16) === LOGO_EDGE && bytes.readUInt32BE(20) === LOGO_EDGE ? bytes : null;
}
