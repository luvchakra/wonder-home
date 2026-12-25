import { rebrand } from "../brand/identity";

/**
 * The words in one element's props, in the saved brand (`brand/identity.ts`):
 * its text, and the few attributes a person reads or hears. What someone is
 * typing (`value`, `defaultValue`) and everything else passes untouched.
 *
 * A component's props are treated like an element's, since a library's own
 * component (a link, a dialog title) draws the text it is handed with React's
 * runtime, not this one.
 */
const SPOKEN = ["aria-label", "aria-description", "aria-valuetext", "title", "alt", "placeholder", "label"] as const;

type Props = Record<string, unknown>;

export function brandedProps<P>(props: P): P {
  if (!props || typeof props !== "object") return props;
  const given = props as Props;
  let next: Props | null = null;
  const set = (key: string, value: unknown) => {
    if (value === given[key]) return;
    next ??= { ...given };
    next[key] = value;
  };
  set("children", brandedChildren(given.children));
  for (const key of SPOKEN) {
    const value = given[key];
    if (typeof value === "string") set(key, rebrand(value));
  }
  return (next ?? props) as P;
}

function brandedChildren(children: unknown): unknown {
  if (typeof children === "string") return rebrand(children);
  if (!Array.isArray(children)) return children;
  let changed = false;
  const next = children.map((child: unknown) => {
    const branded = typeof child === "string" ? rebrand(child) : child;
    changed ||= branded !== child;
    return branded;
  });
  return changed ? next : children;
}
