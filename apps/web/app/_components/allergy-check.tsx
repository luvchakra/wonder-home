"use client";

import { Alert } from "@wonderhome/core/ui/alert";
import type { AllergyStop } from "@wonderhome/core/meals/allergy";

export type AllergyLabels = { notSafe: string; notSafeHousehold: string; planAnyway: string };

/** One line for each person a dish is not safe for, naming the ingredient. */
export function allergyLine(hit: { name: string | null; food: string; ingredient?: string }, labels: AllergyLabels): string {
  const values: Record<string, string> = { name: hit.name ?? "", food: hit.food, ingredient: hit.ingredient ?? "" };
  return (hit.name ? labels.notSafe : labels.notSafeHousehold).replace(/\{(\w+)\}/g, (_, key: string) => values[key] ?? "");
}

/** Shown when a dish was not planned because of an allergy: who, what, and a yes that has to be ticked. */
export function AllergyCheck({ allergy, labels, onTick }: { allergy: AllergyStop; labels: AllergyLabels; onTick?: (key: string | null) => void }) {
  return (
    <div className="space-y-2">
      <Alert>
        {allergy.hits.map((hit) => (
          <span key={`${hit.name}|${hit.food}`} className="block">
            {allergyLine(hit, labels)}
          </span>
        ))}
      </Alert>
      <label className="flex min-h-11 cursor-pointer items-center gap-3 text-sm font-medium">
        <input key={allergy.key} type="checkbox" name="allergyOk" value={allergy.key} onChange={(event) => onTick?.(event.target.checked ? allergy.key : null)} className="size-5 accent-[var(--wh-primary)]" />
        {labels.planAnyway}
      </label>
    </div>
  );
}
