"use client";

import { ShoppingBasket, Utensils } from "lucide-react";
import { createContext, Fragment, useContext, type ReactNode } from "react";

import type { ShortfallItem } from "@wonderhome/core/meals/shortfall";
import { Card } from "@wonderhome/core/ui/card";
import { ExpandableRow } from "@wonderhome/core/ui/expandable-row";
import { Badge, PillLink } from "@wonderhome/core/ui/pill";

import { ChangeMealButton, type MealFormLabels } from "../_components/meal-forms";
import type { GroceryWords } from "../_lib/grocery-words";
import { DishTaste, type DishTasteLabels } from "./dish-taste";
import type { MealCardView } from "./meal-card-view";
import { MealIngredientsSheet, type MealIngredientsLabels } from "./meal-ingredients-sheet";
import { ChooseAgainButton } from "./week-template";

/** What every meal's card on the page has in common, sent once. */
export type MealCardsShared = {
  householdId: string;
  members: { id: string; displayName: string }[];
  recipes: { id: string; name: string }[];
  /** The grocery items the meals use, which `view.kitchen` points into. */
  kitchen: ShortfallItem[];
  labels: MealFormLabels;
  tasteLabels: DishTasteLabels;
  /** `title` keeps `{name}`. */
  ingredientsLabels: MealIngredientsLabels;
  words: Pick<GroceryWords, "language" | "unitWords">;
  viewRecipe: string;
  templatePick: string;
  /** Each meal of the day's own `label`, for a screen reader. */
  chooseAgain: { action: string; working: string; label: Record<string, string> };
};

const Shared = createContext<MealCardsShared | null>(null);

export function MealCardsProvider({ shared, children }: { shared: MealCardsShared; children: ReactNode }) {
  return <Shared.Provider value={shared}>{children}</Shared.Provider>;
}

/** Each piece keeps its own words together, so a line breaks between them, never inside "8:00 am". */
function Pieces({ pieces }: { pieces: string[] }) {
  return pieces.map((piece, index) => (
    <Fragment key={piece}>
      {index > 0 ? " " : null}
      <span className="whitespace-nowrap">
        {piece}
        {index < pieces.length - 1 ? " ·" : null}
      </span>
    </Fragment>
  ));
}

/**
 * A planned meal. Folded by default (the owner, 2026-10-21: "keep all the
 * entries folded, minimise the height of each card so maximum entries are
 * visible"): one short row — picture, meal, dish, when, status — and the
 * chevron opens what is missing, the nutrients and every action (rule 21).
 */
export function MealCard({ view }: { view: MealCardView }) {
  const shared = useContext(Shared);
  if (!shared) throw new Error("A meal card is drawn inside MealCardsProvider");
  const { householdId, tasteLabels } = shared;
  return (
    <Card className="p-1">
      <ul>
        <ExpandableRow
          className="min-h-0 gap-2.5 py-1.5"
          trailingCorner
          trailing={<DishTaste householdId={householdId} dish={view.dish} taste={view.taste.taste} labels={tasteLabels} />}
          summary={
            <>
              {view.picture ? (
                // eslint-disable-next-line @next/next/no-img-element -- a catalog picture from public storage, already sized
                <img src={view.picture} alt="" loading="lazy" className="size-11 shrink-0 rounded-[var(--wh-radius-sm)] object-cover" />
              ) : (
                <span aria-hidden className="grid size-11 shrink-0 place-items-center rounded-[var(--wh-radius-sm)] bg-[var(--wh-tone-meals-soft)] text-[var(--wh-tone-meals)]">
                  <Utensils className="size-5" />
                </span>
              )}
              {/* The words take the card's whole width (the owner, 2026-10-21): like, dislike and the chevron sit in the top-right corner, so only the dish's own line keeps clear of them, and the status rides the time line to keep the card short. */}
              <span className="min-w-0 flex-1 space-y-0.5">
                <span className="flex min-h-9 items-center pe-[7rem] text-sm leading-snug font-semibold">
                  <span className="min-w-0 break-words">{view.name}</span>
                </span>
                <span className="block text-xs leading-relaxed text-[var(--wh-foreground-muted)]">
                  <Pieces pieces={view.line} />{" "}
                  <Badge tone={view.tone} className="align-middle">
                    {view.status}
                  </Badge>
                </span>
              </span>
            </>
          }
        >
          <MealDetail view={view} shared={shared} />
        </ExpandableRow>
      </ul>
    </Card>
  );
}

/** Drawn once the card is opened. */
function MealDetail({ view, shared }: { view: MealCardView; shared: MealCardsShared }) {
  const { householdId, members, recipes, kitchen, labels, ingredientsLabels, words, chooseAgain } = shared;
  return (
    <>
      <p className="text-xs text-[var(--wh-foreground-muted)]">
        {view.fromTemplate ? <span className="font-medium text-[var(--wh-primary)]">{shared.templatePick} · </span> : null}
        <Pieces pieces={view.detail} />
      </p>
      {view.stock?.kind === "to_buy" ? (
        <div className="mt-2 space-y-1">
          <p
            className={
              view.stock.urgent
                ? "flex items-center gap-1.5 rounded-[var(--wh-radius-sm)] bg-[var(--wh-attention-soft)] px-2.5 py-1.5 text-xs text-[var(--wh-attention)]"
                : "flex items-center gap-1.5 rounded-[var(--wh-radius-sm)] bg-[var(--wh-surface-muted)] px-2.5 py-1.5 text-xs text-[var(--wh-foreground-muted)]"
            }
          >
            <ShoppingBasket aria-hidden className="size-3.5 shrink-0" /> <span>{view.stock.items}</span>
          </p>
          <p className="text-xs text-[var(--wh-foreground-muted)]">{view.stock.note}</p>
        </div>
      ) : view.stock ? (
        <p className="mt-2 text-xs text-[var(--wh-handled)]">{view.stock.note}</p>
      ) : null}
      {view.nutrients ? <p className="mt-1.5 text-xs text-[var(--wh-foreground-subtle)]">{view.nutrients}</p> : null}
      {view.taste.likedBy ? <p className="mt-1.5 text-xs text-[var(--wh-handled)]">{view.taste.likedBy}</p> : null}
      <div className="mt-3 flex flex-wrap gap-1.5">
        {view.hasRecipe ? (
          <PillLink href="/meals?tab=recipes" tone="quiet">
            {shared.viewRecipe}
          </PillLink>
        ) : null}
        <MealIngredientsSheet
          householdId={householdId}
          mealId={view.id}
          mealName={view.name}
          ingredients={view.ingredients}
          groceries={view.kitchen.flatMap((place) => kitchen[place] ?? [])}
          recipeServes={view.recipeServes}
          recipes={recipes}
          servings={view.servings}
          words={words}
          labels={ingredientsLabels}
        />
        <ChangeMealButton
          householdId={householdId}
          meal={{ id: view.id, name: view.name, slot: view.slot, onDate: view.onDate, readyByTime: view.readyByTime, cookMemberId: view.cookMemberId, recipeId: view.recipeId }}
          members={members}
          recipes={recipes}
          labels={labels}
        />
        {view.chooseAgain ? (
          <ChooseAgainButton
            householdId={householdId}
            mealId={view.id}
            onDate={view.onDate}
            labels={{ action: chooseAgain.action, working: chooseAgain.working, label: chooseAgain.label[view.slot] ?? chooseAgain.action }}
          />
        ) : null}
      </div>
    </>
  );
}
