import {
  GRADIENTS,
  HEART_PATH,
  HOUSE_PATH,
  VIEW_BOX,
} from "../../brand/mark";
import { brand } from "../../brand/identity";
import { useId } from "react";

import { cn } from "../../lib/cn";

/**
 * The WonderHome mark: a rounded tile carrying the brand's Primary-to-
 * Secondary gradient, a white house silhouette, and a heart cut from its
 * centre so the gradient shows through.
 *
 * Inline SVG rather than an image so it scales without a second asset, costs
 * no request, and needs no per-surface variant — unlike the previous mark,
 * this one carries its own tile rather than reading the page it sits on, so
 * it looks identical in a header, a card or a dark footer. The geometry
 * lives in `brand/mark.ts`, which the icon files on disk are generated from
 * too — the mark in the header and the icon on a home screen cannot drift.
 *
 * **Gradient ids.** Every instance gets its own id. A page can carry the
 * mark twice with one copy hidden — the sign-in screen's illustrated panel
 * and its phone header — and a browser resolves `url(#…)` to the first
 * element with that id in the document, even one inside a `display: none`
 * subtree, whose gradient then paints nothing. `useId` is stable across
 * server and client.
 */
export function BrandMark({
  className,
  size = 28,
  idPrefix,
  title,
}: {
  className?: string;
  size?: number;
  idPrefix?: string;
  /** Give the mark a name when it is the only thing identifying the product. */
  title?: string;
}) {
  const generated = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const { logo, files } = brand().saved;
  if (logo && files) {
    return (
      // eslint-disable-next-line @next/next/no-img-element -- a small picture already cut to size, served by name (app/brand)
      <img src={`/brand/${files}/logo.png`} width={size} height={size} alt={title ?? ""} className={cn("shrink-0 object-contain", className)} />
    );
  }
  const prefix = idPrefix ?? `wh-mark-${generated}`;
  const gradientId = `${prefix}-tile`;
  const tile = GRADIENTS.tile;
  const radius = VIEW_BOX * 0.2237;

  return (
    <svg
      viewBox={`0 0 ${VIEW_BOX} ${VIEW_BOX}`}
      width={size}
      height={size}
      role={title ? "img" : undefined}
      aria-hidden={title ? undefined : true}
      aria-label={title}
      className={cn("shrink-0", className)}
    >
      <defs>
        <linearGradient
          id={gradientId}
          x1={tile.x1}
          y1={tile.y1}
          x2={tile.x2}
          y2={tile.y2}
          gradientUnits="userSpaceOnUse"
        >
          {tile.stops.map((stop, index) => (
            <stop key={stop.offset} offset={stop.offset} style={{ stopColor: `var(${STOP_VARS[index]}, ${stop.color})` }} />
          ))}
        </linearGradient>
      </defs>

      <rect x={0} y={0} width={VIEW_BOX} height={VIEW_BOX} rx={radius} fill={`url(#${gradientId})`} />
      <path d={HOUSE_PATH} fill="#ffffff" />
      <path d={HEART_PATH} fill={`url(#${gradientId})`} />
    </svg>
  );
}

/** The saved brand colours, when there are any (`brand/palette.ts`); else the mark's own. */
const STOP_VARS = ["--wh-mark-from", "--wh-mark-middle", "--wh-mark-to"] as const;

/** Longer than this, a saved name or tagline takes two lines, whole, rather than running under the buttons beside it. */
const ONE_LINE = { name: 14, tagline: 36 };

/**
 * The mark with the name beside it, as the brand sheet's lockup: the house
 * tile, then the name in the brand's ink, and the tagline set small,
 * upper-case and letter-spaced beneath. The logo, the name and the tagline
 * are the ones saved in Platform admin → Branding.
 */
export function Wordmark({
  className,
  tagline = false,
  taglineClassName,
  nameClassName,
  size = 28,
}: {
  className?: string;
  tagline?: boolean;
  /** Overrides the name's size for this call site only (the phone header keeps it within the screen's width). */
  nameClassName?: string;
  /** Overrides the tagline's own size/weight/tracking for this call site only — every other Wordmark keeps the default. */
  taglineClassName?: string;
  size?: number;
}) {
  const { name, tagline: line } = brand();
  const longName = name.length > ONE_LINE.name;
  return (
    <span className={cn("inline-flex items-center gap-2.5", longName && "max-w-full min-w-0", className)}>
      <BrandMark size={size} />
      {/* The name and tagline are the brand's own English, so they keep
          their own direction inside a right-to-left page. */}
      <span className="min-w-0 leading-tight" dir="ltr" lang="en">
        <span className={cn("block text-[1.0625rem] font-bold tracking-tight whitespace-nowrap", nameClassName, longName && "text-sm leading-tight wrap-anywhere whitespace-normal")}>
          <span style={{ color: "var(--wh-brand-letter-ink)" }}>{name}</span>
        </span>
        {tagline ? (
          <span
            className={cn(
              "mt-0.5 block text-[0.5625rem] font-semibold tracking-[0.14em] whitespace-nowrap text-[var(--wh-foreground-muted)] uppercase",
              taglineClassName,
              line.length > ONE_LINE.tagline && "whitespace-normal",
            )}
          >
            {line}
          </span>
        ) : null}
      </span>
    </span>
  );
}
