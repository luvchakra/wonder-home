import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { GrownRoom, useGrown } from "./use-grown";

function List({ rows, first }: { rows: number; first?: number }) {
  const drawn = useGrown(first);
  const all = Array.from({ length: rows }, (_, index) => index);
  return (
    <ul>
      {all.map((index) => (drawn(index) ? <li key={index}>row {index}</li> : null))}
      <GrownRoom rows={all.filter((index) => !drawn(index)).length} rowHeight={100} />
    </ul>
  );
}
const page = (props: Parameters<typeof List>[0]) => renderToStaticMarkup(<List {...props} />);

describe("a long list in the server's page", () => {
  it("draws the first rows, and holds the room of the rest so a reload lands where the reader was", () => {
    const html = page({ rows: 150 });
    expect(html.match(/row \d+/g)).toHaveLength(24);
    expect(html).toContain("height:12600px");
    expect(html).toContain('aria-hidden="true"');
  });

  it.each([0, 1, 23, 24])("draws all %i rows of a short list and holds no room", (rows) => {
    const html = page({ rows });
    expect(html.match(/row \d+/g) ?? []).toHaveLength(rows);
    expect(html).not.toContain("height:");
  });

  it("holds exactly one row's room for one row over", () => {
    expect(page({ rows: 25 })).toContain("height:100px");
  });
});
