"use client";
/* eslint-disable @next/next/no-img-element -- the chosen logo is a data URL */

import { useActionState, useEffect, useRef, useState, type CSSProperties } from "react";

import { PRODUCT_TAGLINE, type SavedBrand } from "@wonderhome/core/brand/identity";
import { HEART_PATH, HOUSE_PATH, VIEW_BOX } from "@wonderhome/core/brand/mark";
import { HEX, actionColor, colorProblem, markStops } from "@wonderhome/core/brand/palette";
import { Alert } from "@wonderhome/core/ui/alert";
import { Button } from "@wonderhome/core/ui/button";
import { Card } from "@wonderhome/core/ui/card";
import { Field } from "@wonderhome/core/ui/field";

import { Panel } from "../_ui/page-title";
import { saveBrandingAction, type BrandingState } from "./actions";

const IDLE: BrandingState = { tone: null, message: null };
/** The square every logo is kept as (`_lib/brand-pictures.tsx` checks it). */
const EDGE = 512;

const COLORS = [
  { name: "primary", label: "Main colour", hint: "Buttons and links" },
  { name: "secondary", label: "Second colour", hint: "Gradients and highlights" },
  { name: "background", label: "Page background", hint: "Behind the white cards" },
  { name: "ink", label: "Text colour", hint: "Headings and text" },
] as const;
type ColorName = (typeof COLORS)[number]["name"];

/** Any picture the browser can open, fitted whole into a clear square PNG. */
async function squarePng(file: File): Promise<string | null> {
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    // An SVG without a size of its own draws at the full square.
    const width = image.naturalWidth || EDGE;
    const height = image.naturalHeight || EDGE;
    const scale = EDGE / Math.max(width, height);
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = EDGE;
    const pen = canvas.getContext("2d");
    if (!pen) return null;
    pen.imageSmoothingQuality = "high";
    pen.drawImage(image, (EDGE - width * scale) / 2, (EDGE - height * scale) / 2, width * scale, height * scale);
    return canvas.toDataURL("image/png");
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function BrandingForm({ saved, changed, canEdit }: { saved: SavedBrand; changed: boolean; canEdit: boolean }) {
  const [state, save, saving] = useActionState(saveBrandingAction, IDLE);
  const [name, setName] = useState(saved.name ?? "");
  const [tagline, setTagline] = useState(saved.tagline ?? "");
  const [colors, setColors] = useState<Record<ColorName, string>>({ primary: saved.primary!, secondary: saved.secondary!, background: saved.background!, ink: saved.ink! });
  /** A data URL just picked, "remove", or empty for the one already saved. */
  const [logo, setLogo] = useState("");
  const [logoProblem, setLogoProblem] = useState<string | null>(null);
  const picker = useRef<HTMLInputElement>(null);

  // The name, colours and tab icon already on this page were written when it loaded: load it again with the new ones.
  useEffect(() => {
    if (!state.savedAt) return;
    const timer = setTimeout(() => window.location.reload(), 1500);
    return () => clearTimeout(timer);
  }, [state.savedAt]);

  const shownLogo = logo === "remove" ? null : logo || (saved.logo && saved.files ? `/brand/${saved.files}/logo.png` : null);
  const valid = Object.values(colors).every((color) => HEX.test(color));
  const problem = valid ? colorProblem(colors) : "A colour looks like #6366f1: # and six letters or numbers.";
  const action = HEX.test(colors.primary) ? actionColor(colors.primary) : "#6366f1";

  async function pick(file: File | undefined) {
    if (!file) return;
    const png = await squarePng(file);
    setLogoProblem(png ? null : "That file couldn't be opened as a picture. Try a PNG, JPG or SVG.");
    if (png) setLogo(png);
  }

  return (
    <form action={save} className="space-y-6">
      <fieldset disabled={!canEdit || saving} className="space-y-6">
        <Panel title="Name and words" description="The name replaces the current one everywhere, in all eight languages. HomeTalk, HomeSend and HomeBrain keep their names.">
          <Field label="App name" name="name" value={name} onChange={(event) => setName(event.target.value)} maxLength={24} required autoComplete="off" hint="2 to 24 characters." />
          <Field label="Name under the icon" name="shortName" defaultValue={saved.shortName ?? ""} maxLength={12} autoComplete="off" hint="On a phone's home screen, up to 12 characters. Empty: the app name." />
          <Field label="Tagline" name="tagline" value={tagline} onChange={(event) => setTagline(event.target.value)} maxLength={40} autoComplete="off" hint="Beside the logo, in emails and on shared links. Shown as you write it in every language. Empty: the original line." />
          <Field label="Description" name="description" defaultValue={saved.description ?? ""} maxLength={200} autoComplete="off" hint="One sentence for search engines and shared links. Empty: the original one, with the new name." />
        </Panel>

        <Panel title="Logo" description="Used in the app, emails, the browser tab, the home-screen icon and shared links. The app name is written beside it, so upload the symbol without the name.">
          <div className="flex flex-wrap items-center gap-4">
            <Mark logo={shownLogo} colors={valid ? colors : null} size={72} />
            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="secondary" onClick={() => picker.current?.click()}>{shownLogo ? "Replace logo" : "Upload a logo"}</Button>
              {shownLogo ? <Button type="button" variant="quiet" onClick={() => { setLogo(saved.logo ? "remove" : ""); setLogoProblem(null); }}>Use the house instead</Button> : null}
            </div>
            <input
              ref={picker}
              type="file"
              accept="image/png,image/jpeg,image/webp,image/svg+xml"
              aria-label="Logo file"
              className="sr-only"
              tabIndex={-1}
              onChange={(event) => {
                void pick(event.target.files?.[0]);
                event.target.value = "";
              }}
            />
            <input type="hidden" name="logo" value={logo.replace(/^data:image\/png;base64,/, "")} />
          </div>
          <p className="text-xs text-[var(--wh-foreground-subtle)]">PNG, JPG, WebP or SVG. A square picture with a clear background works best.</p>
          {logoProblem ? <Alert tone="risk">{logoProblem}</Alert> : null}
        </Panel>

        <Panel title="Colours" description="Colours that carry a meaning stay the same: green for handled, amber for attention, red for risk, and each area's own.">
          <div className="grid gap-4 sm:grid-cols-2">
            {COLORS.map((color) => (
              <div key={color.name} className="flex items-end gap-2">
                <input
                  type="color"
                  aria-label={`Pick the ${color.label.toLowerCase()}`}
                  value={HEX.test(colors[color.name]) ? colors[color.name] : "#000000"}
                  onChange={(event) => setColors({ ...colors, [color.name]: event.target.value })}
                  className="mb-[1.375rem] size-11 shrink-0 cursor-pointer rounded-[var(--wh-radius-sm)] border border-[var(--wh-border)] bg-[var(--wh-surface)] p-1"
                />
                <div className="min-w-0 flex-1">
                  <Field label={color.label} name={color.name} value={colors[color.name]} onChange={(event) => setColors({ ...colors, [color.name]: event.target.value.trim().toLowerCase() })} hint={color.hint} maxLength={7} spellCheck={false} autoComplete="off" />
                </div>
              </div>
            ))}
          </div>
          {problem ? <Alert tone="risk">{problem}</Alert> : null}
          {!problem && action !== colors.primary ? <p className="text-sm text-[var(--wh-foreground-muted)]">Buttons use a slightly darker shade of the main colour, so white text on them can be read.</p> : null}
        </Panel>

        <Card className="space-y-3">
          <h2 className="text-base font-semibold tracking-tight">Preview</h2>
          <div
            className="space-y-4 rounded-[var(--wh-radius-sm)] border border-[var(--wh-border)] p-4"
            style={(valid ? { background: colors.background, color: colors.ink } : {}) as CSSProperties}
          >
            <div className="flex items-center gap-2.5">
              <Mark logo={shownLogo} colors={valid ? colors : null} size={36} />
              <div className="min-w-0 leading-tight">
                <p className="text-[1.0625rem] font-bold tracking-tight break-words">{name || " "}</p>
                <p className="text-[0.625rem] font-semibold tracking-[0.12em] uppercase opacity-70">{tagline || PRODUCT_TAGLINE}</p>
              </div>
            </div>
            <div className="space-y-3 rounded-[var(--wh-radius-sm)] bg-white p-4">
              <p className="text-sm">Hello! {name} has today under control.</p>
              <span className="inline-flex min-h-11 items-center rounded-full px-5 text-sm font-semibold text-white" style={{ background: action }}>Open HomeTalk</span>
            </div>
          </div>
        </Card>

        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" disabled={Boolean(problem) || name.trim().length < 2}>{saving ? "Saving…" : "Save branding"}</Button>
          {changed ? <Button type="submit" name="original" value="1" variant="quiet" formNoValidate>Go back to the original branding</Button> : null}
        </div>
      </fieldset>
      {canEdit ? null : <p className="text-sm text-[var(--wh-foreground-muted)]">Operators and the owner can change this.</p>}
      <div aria-live="polite">{state.message ? <Alert tone={state.tone === "risk" ? "risk" : "info"}>{state.message}</Alert> : null}</div>
    </form>
  );
}

/** The logo as it will look: the picture, or the house in the colours being chosen. */
function Mark({ logo, colors, size }: { logo: string | null; colors: SavedBrand | null; size: number }) {
  if (logo) return <img src={logo} alt="" width={size} height={size} className="shrink-0 object-contain" />;
  const id = `brand-preview-${size}`;
  return (
    <svg viewBox={`0 0 ${VIEW_BOX} ${VIEW_BOX}`} width={size} height={size} aria-hidden className="shrink-0">
      <defs>
        <linearGradient id={id} x1={4} y1={4} x2={60} y2={60} gradientUnits="userSpaceOnUse">
          {markStops(colors ?? {}).map((stop) => <stop key={stop.offset} offset={stop.offset} stopColor={stop.color} />)}
        </linearGradient>
      </defs>
      <rect width={VIEW_BOX} height={VIEW_BOX} rx={VIEW_BOX * 0.2237} fill={`url(#${id})`} />
      <path d={HOUSE_PATH} fill="#ffffff" />
      <path d={HEART_PATH} fill={`url(#${id})`} />
    </svg>
  );
}
