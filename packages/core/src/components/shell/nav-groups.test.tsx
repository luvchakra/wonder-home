import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { secondaryNavigationFor } from "../../navigation/secondary-navigation";
import { NavGroups } from "./nav-groups";

const adult = secondaryNavigationFor({ permissions: ["finance.view", "school.manage"], tone: "adult" });
const child = secondaryNavigationFor({ permissions: ["school.view_own"], tone: "child" });

/** Each submenu heading's words, with whether it is open. */
const headings = (html: string) => [...html.matchAll(/<button[^>]*aria-expanded="(true|false)".*?<span class="min-w-0[^"]*">(.*?)<\/span>/g)].map((m) => [m[2]?.replace("&amp;", "&"), m[1]]);

describe("the household menu", () => {
  it("shows submenus, with only the current page's open", () => {
    const html = renderToStaticMarkup(<NavGroups items={adult} pathname="/bills/123" />);
    expect(headings(html)).toEqual([
      ["Family & People", "false"],
      ["Home & Food", "false"],
      ["Money & Health", "true"],
      ["Smart tools", "false"],
    ]);
    expect(html).toMatch(/aria-current="page"[^>]*href="\/bills"|href="\/bills"[^>]*aria-current="page"/);
  });

  it("shows a group of one as its own link, never a submenu", () => {
    const html = renderToStaticMarkup(<NavGroups items={child} pathname="/" />);
    expect(headings(html)).toEqual([["Family & People", "false"]]);
    expect(html).toContain('href="/meals"');
    expect(html).toContain('href="/places"');
  });
});
