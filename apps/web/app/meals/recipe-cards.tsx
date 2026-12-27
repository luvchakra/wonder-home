"use client";

import { CookingPot } from "lucide-react";
import Link from "@wonderhome/core/ui/quiet-link";
import type { ReactNode } from "react";

import { numberFormat } from "@wonderhome/core/lib/intl";
import type { RecipeForEdit } from "@wonderhome/core/meals/repository";
import { recipeShareText, type RecipeShareWords } from "@wonderhome/core/meals/recipe-share";
import { Card } from "@wonderhome/core/ui/card";
import { useGrown } from "@wonderhome/core/ui/use-grown";

import { EditRecipeButton, RemoveRecipeButton, type MealFormLabels } from "../_components/meal-forms";
import { DishTaste, type DishTasteLabels } from "./dish-taste";
import type { Taste } from "./meal-card-view";
import { RecipeShareButton, type RecipeShareLabels } from "./recipe-share-button";

/** How many cards of each grid come drawn with the page; the rest follow at once, in room kept for them. */
const FIRST = 8;

/**
 * A card's bottom row: an optional control at the left (the recipe card's
 * cross, 25-050), the thumbs at the right, and "Liked by …" on its own line
 * above them when someone liked it, so no name is squeezed beside them (rule 11).
 */
function TasteLine({ dish, householdId, taste, labels, leading }: { dish: string; householdId: string; taste: Taste; labels: DishTasteLabels; leading?: ReactNode }) {
  return (
    <div className="mt-2 border-t border-[var(--wh-border)] pt-1">
      {taste.likedBy ? <p className="pt-1 text-[0.6875rem] break-words text-[var(--wh-handled)]">{taste.likedBy}</p> : null}
      <div className="flex items-center justify-between gap-1">
        {leading ?? <span aria-hidden />}
        <DishTaste householdId={householdId} dish={dish} taste={taste.taste} labels={labels} />
      </div>
    </div>
  );
}

export type HouseholdRecipeView = {
  recipe: RecipeForEdit;
  /** Its own picture, else its catalog dish's. */
  picture: string | null;
  /** Its own picture only, for the edit form. */
  ownPicture: string | null;
  timeServes: string;
  nutrients: string | null;
  taste: Taste;
};

/** The household's own recipes, each with its page, edit, share, like and remove. */
export function HouseholdRecipes({
  householdId,
  recipes,
  labels,
  tasteLabels,
  shareLabels,
  share,
}: {
  householdId: string;
  recipes: HouseholdRecipeView[];
  labels: MealFormLabels;
  tasteLabels: DishTasteLabels;
  /** `title` and `shareLabel` keep `{name}`. */
  shareLabels: RecipeShareLabels;
  /** The message's words, with the units' names and the language its numbers are written in. */
  share: Omit<RecipeShareWords, "unitName" | "number"> & { unitNames: Record<string, string>; language: string };
}) {
  const drawn = useGrown(FIRST);
  const message = (recipe: RecipeForEdit) => {
    const number = numberFormat(share.language, { maximumFractionDigits: 2 });
    return recipeShareText(recipe, { ...share, unitName: (unit) => share.unitNames[unit] ?? unit, number: (value) => number.format(value) });
  };
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
      {recipes.map(({ recipe, picture, ownPicture, timeServes, nutrients, taste }, index) =>
        !drawn(index) ? (
          <div key={recipe.id} aria-hidden className="h-60" />
        ) : (
          <Card key={recipe.id} className="wh-lift relative flex flex-col p-3 focus-within:ring-2 focus-within:ring-[var(--wh-primary)]">
            {picture ? (
              // eslint-disable-next-line @next/next/no-img-element -- the household's own picture (signed) or a catalog one, already sized
              <img src={picture} alt="" loading="lazy" className="h-24 w-full rounded-[var(--wh-radius-sm)] object-cover" />
            ) : (
              <div aria-hidden className="grid h-24 place-items-center rounded-[var(--wh-radius-sm)] bg-[var(--wh-tone-meals-soft)]">
                <CookingPot className="size-8 text-[var(--wh-tone-meals)]" />
              </div>
            )}
            <div className="mt-2 flex items-start gap-1">
              <div className="min-w-0 flex-1">
                <Link href={`/meals/recipes/mine/${recipe.id}`} className="text-sm font-semibold break-words after:absolute after:inset-0 after:content-[''] focus-visible:outline-none">
                  {recipe.name}
                </Link>
                <p className="text-[0.6875rem] text-[var(--wh-foreground-subtle)]">{timeServes}</p>
                {nutrients ? <p className="text-[0.6875rem] text-[var(--wh-foreground-subtle)]">{nutrients}</p> : null}
              </div>
              <div className="relative z-10 flex shrink-0 flex-col items-center">
                <EditRecipeButton householdId={householdId} labels={labels} recipe={recipe} pictureUrl={ownPicture} />
                <RecipeShareButton name={recipe.name} message={() => message(recipe)} cardPath={`/meals/recipe-card/${recipe.id}?lang=${share.language}`} labels={shareLabels} />
              </div>
            </div>
            <div className="relative z-10">
              <TasteLine
                dish={recipe.name}
                householdId={householdId}
                taste={taste}
                labels={tasteLabels}
                leading={<RemoveRecipeButton householdId={householdId} labels={labels} recipe={{ id: recipe.id, name: recipe.name }} />}
              />
            </div>
          </Card>
        ),
      )}
    </div>
  );
}

export type DishIdeaView = { id: string; slug: string; name: string; imageUrl: string | null; facts: string; kcal: string | null; taste: Taste };

/** WonderHome's own dishes (25-022), each opening its recipe. */
export function DishIdeas({ householdId, dishes, tasteLabels }: { householdId: string; dishes: DishIdeaView[]; tasteLabels: DishTasteLabels }) {
  const drawn = useGrown(FIRST);
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
      {dishes.map((dish, index) =>
        !drawn(index) ? (
          <div key={dish.id} aria-hidden className="pb-32">
            <div className="aspect-[4/3]" />
          </div>
        ) : (
          <Card key={dish.id} className="wh-lift flex h-full flex-col overflow-hidden p-0">
            <Link href={`/meals/recipes/${dish.slug}`} className="group block flex-1 rounded-t-[var(--wh-radius)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--wh-primary)]">
              {dish.imageUrl ? (
                // eslint-disable-next-line @next/next/no-img-element -- a catalog picture from public storage, already sized
                <img src={dish.imageUrl} alt="" loading="lazy" className="aspect-[4/3] w-full object-cover" />
              ) : (
                <div aria-hidden className="grid aspect-[4/3] place-items-center bg-[var(--wh-tone-meals-soft)]">
                  <CookingPot className="size-8 text-[var(--wh-tone-meals)]" />
                </div>
              )}
              <div className="space-y-0.5 p-3">
                <p className="text-sm font-semibold break-words">{dish.name}</p>
                <p className="text-[0.6875rem] text-[var(--wh-foreground-subtle)]">{dish.facts}</p>
                {dish.kcal ? <p className="text-[0.6875rem] text-[var(--wh-foreground-subtle)]">{dish.kcal}</p> : null}
              </div>
            </Link>
            <div className="px-3 pb-2">
              <TasteLine dish={dish.name} householdId={householdId} taste={dish.taste} labels={tasteLabels} />
            </div>
          </Card>
        ),
      )}
    </div>
  );
}
