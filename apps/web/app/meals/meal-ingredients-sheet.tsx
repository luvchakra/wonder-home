"use client";

import { ShoppingBasket } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";

import type { GroceryItem } from "@wonderhome/core/commerce/inventory";
import type { AllergyStop } from "@wonderhome/core/meals/allergy";
import type { IngredientNeed } from "@wonderhome/core/meals/meals";
import { ingredientRowsOf } from "@wonderhome/core/meals/ingredient-lines";
import { ingredientNames, mealIngredientState, servingScale, type ShortfallLine } from "@wonderhome/core/meals/shortfall";
import { Alert } from "@wonderhome/core/ui/alert";
import { Button } from "@wonderhome/core/ui/button";
import { IconTile } from "@wonderhome/core/ui/icon-tile";
import { IngredientRows, type IngredientRowsLabels, type IngredientSearchLabels } from "@wonderhome/core/ui/ingredient-rows";
import { Pill, PillLink } from "@wonderhome/core/ui/pill";
import { Select } from "@wonderhome/core/ui/select";
import { Sheet } from "@wonderhome/core/ui/sheet";

import { AllergyCheck, type AllergyLabels } from "../_components/allergy-check";
import { useKeptForm } from "../_components/use-kept-form";
import { addMealIngredientsAction, addMealShortfallsAction, attachRecipeToMealAction, searchIngredientChoicesAction } from "../(auth)/meal-actions";
import type { GroceryWords } from "../_lib/grocery-words";
import { fill, newKey, pluralOf, sayAmount } from "../groceries/_components/amounts";

export type MealIngredientsLabels = {
  trigger: string;
  title: string;
  lede: string;
  servings: string;
  servingsHint: string;
  needs: string;
  have: string;
  haveUnknown: string;
  onList: string;
  add: string;
  estimate: string;
  unmeasured: string;
  onListNames: string;
  inKitchenNames: string;
  noneOnList: string;
  noneInKitchen: string;
  noIngredients: string;
  open: string;
  failed: string;
  addAll: Record<string, string>;
  added: Record<string, string>;
  /** A meal with no ingredients: write them here, or use a recipe (never a dead end). */
  empty: {
    lede: string;
    write: string;
    rows: Omit<IngredientRowsLabels, "legend"> & { search: IngredientSearchLabels };
    unitNames: Record<string, string>;
    save: string;
    saving: string;
    orRecipe: string;
    noRecipe: string;
    allergy: AllergyLabels;
    useRecipe: string;
  };
};

/**
 * A meal's ingredients, as what to buy (HomeFood 25-003a, design §3.5):
 * only the shortfalls — what the meal needs at the servings planned, less what
 * is In Kitchen and what is already on To Buy — and one action, **Add n to the
 * list**. Below it, which ingredients To Buy already has and which are In
 * Kitchen, from `mealIngredientState`, the reading the meal card shows too. The numbers move as the servings change, worked out here by the
 * same pure function the server runs again before anything is added.
 */
export function MealIngredientsSheet({
  householdId,
  mealId,
  ingredients,
  groceries,
  recipeServes,
  servings,
  words,
  labels,
  recipes = [],
}: {
  householdId: string;
  mealId: string;
  /** The household's recipes, offered when the meal has no ingredients yet. */
  recipes?: { id: string; name: string }[];
  ingredients: IngredientNeed[];
  groceries: GroceryItem[];
  recipeServes: number | null;
  servings: number | null;
  words: Pick<GroceryWords, "language" | "unitWords">;
  labels: MealIngredientsLabels;
}) {
  const [open, setOpen] = useState(false);
  const [planned, setPlanned] = useState<number | null>(servings ?? recipeServes);
  const [result, setResult] = useState<{ added: number } | { error: true } | null>(null);
  const [pending, startTransition] = useTransition();

  // The same reading the meal card shows, at the servings picked here.
  const stock = mealIngredientState({ ingredients, scale: servingScale(planned, recipeServes), groceries });
  const plan = stock.plan;
  const say = (amount: { quantity: number; unit: string }) => sayAmount(words, amount);
  const choices = [...new Set([...Array.from({ length: 12 }, (_, index) => index + 1), ...(planned && planned > 12 ? [planned] : [])])];

  const describe = (line: ShortfallLine) =>
    [
      line.need ? fill(labels.needs, { amount: say(line.need) }) : null,
      line.have ? fill(labels.have, { amount: say(line.have) }) : labels.haveUnknown,
      line.onList ? fill(labels.onList, { amount: say(line.onList) }) : null,
    ]
      .filter(Boolean)
      .join(" · ");

  const add = () => {
    setResult(null);
    startTransition(async () => {
      const done = await addMealShortfallsAction({ householdId, mealId, servings: recipeServes ? planned : null, key: newKey("meal") });
      setResult("added" in done ? { added: done.added } : { error: true });
    });
  };

  return (
    <>
      <Pill type="button" tone="quiet" onClick={() => setOpen(true)}>
        <ShoppingBasket aria-hidden className="size-3.5" /> {labels.trigger}
      </Pill>
      <Sheet open={open} onOpenChange={setOpen} title={labels.title} description={labels.lede}>
        <div className="space-y-4">
          {recipeServes ? (
            <div className="space-y-1">
              <Select
                label={labels.servings}
                name="servings"
                value={String(planned ?? recipeServes)}
                onChange={(event) => {
                  setPlanned(Number(event.target.value));
                  setResult(null);
                }}
              >
                {choices.map((count) => (
                  <option key={count} value={count}>
                    {count}
                  </option>
                ))}
              </Select>
              <p className="text-xs text-[var(--wh-foreground-subtle)]">{fill(labels.servingsHint, { count: recipeServes })}</p>
            </div>
          ) : null}

          {ingredients.length === 0 ? (
            <NoIngredientsYet householdId={householdId} mealId={mealId} recipes={recipes} labels={labels.empty} />
          ) : plan.short.length === 0 ? (
            // "Nothing to add" is about the list only: what is still to buy is said to be on it, never "at home".
            <p className="text-sm text-[var(--wh-handled)]">{stock.onList.length > 0 ? labels.noneOnList : labels.noneInKitchen}</p>
          ) : (
            <ul className="divide-y divide-[var(--wh-border)]">
              {plan.short.map((line) => (
                <li key={line.name} className="flex items-start gap-3 py-2.5">
                  <IconTile icon={ShoppingBasket} tone="meals" size="sm" />
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium">{line.name}</p>
                    <p className="text-xs text-[var(--wh-foreground-muted)]">{describe(line)}</p>
                    {line.basis !== "measured" ? (
                      <p className="text-xs text-[var(--wh-foreground-subtle)]">{line.need ? labels.estimate : labels.unmeasured}</p>
                    ) : null}
                  </div>
                  {line.short ? <p className="shrink-0 text-sm font-semibold">{fill(labels.add, { amount: say(line.short) })}</p> : null}
                </li>
              ))}
            </ul>
          )}

          {stock.onList.length > 0 ? (
            <p className="text-xs text-[var(--wh-foreground-muted)]">{fill(labels.onListNames, { names: ingredientNames(stock.onList) })}</p>
          ) : null}
          {stock.inKitchen.length > 0 ? (
            <p className="text-xs text-[var(--wh-foreground-subtle)]">{fill(labels.inKitchenNames, { names: ingredientNames(stock.inKitchen) })}</p>
          ) : null}

          {result && "error" in result ? <Alert>{labels.failed}</Alert> : null}
          {result && "added" in result ? (
            <div className="flex flex-wrap items-center gap-2" role="status">
              <p className="text-sm text-[var(--wh-handled)]">{pluralOf(words.language, labels.added, result.added)}</p>
              <PillLink href="/groceries?view=to-buy" tone="quiet">
                {labels.open}
              </PillLink>
            </div>
          ) : null}

          {plan.short.length > 0 ? (
            <Button type="button" className="w-full" disabled={pending} onClick={add}>
              {pluralOf(words.language, labels.addAll, plan.short.length)}
            </Button>
          ) : null}
        </div>
      </Sheet>
    </>
  );
}

/**
 * A meal planned without a recipe has nothing to check yet. Rather than
 * saying "pick a recipe" with nowhere to pick one, the sheet lets the person
 * list what it needs — each raw item with how much of it, the unit picked
 * (`IngredientRows`) — or use one of their recipes, right here.
 */
function NoIngredientsYet({
  householdId,
  mealId,
  recipes,
  labels,
}: {
  householdId: string;
  mealId: string;
  recipes: { id: string; name: string }[];
  labels: MealIngredientsLabels["empty"];
}) {
  const router = useRouter();
  const [recipeId, setRecipeId] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [allergy, setAllergy] = useState<AllergyStop | null>(null);
  const [allergyOk, setAllergyOk] = useState<string | null>(null);
  const [typedAllergy, setTypedAllergy] = useState<AllergyStop | null>(null);
  const [pending, startTransition] = useTransition();

  const saveLines = (form: FormData) =>
    startTransition(async () => {
      const done = await addMealIngredientsAction({ householdId, mealId, rows: ingredientRowsOf(form, "ingredient"), allergyOk: form.get("allergyOk")?.toString() ?? null });
      setTypedAllergy(done.allergy ?? null);
      if (done.allergy) return;
      if (done.error) setError(done.error);
      else router.refresh();
    });
  // Kept as written while the allergy is asked about.
  const submitLines = useKeptForm(saveLines);
  const useRecipe = () =>
    startTransition(async () => {
      const form = new FormData();
      form.set("householdId", householdId);
      form.set("mealId", mealId);
      form.set("recipeId", recipeId);
      if (allergyOk) form.set("allergyOk", allergyOk);
      const done = await attachRecipeToMealAction({}, form);
      setAllergy(done.allergy ?? null);
      setAllergyOk(null);
      if (done.allergy) return;
      if (done.error) setError(done.error);
      else router.refresh();
    });

  return (
    <div className="space-y-3">
      <p className="text-sm text-[var(--wh-foreground-muted)]">{labels.lede}</p>
      {error ? <Alert>{error}</Alert> : null}
      <form onSubmit={submitLines} className="space-y-3">
        <IngredientRows
          prefix="ingredient"
          labels={{ ...labels.rows, legend: labels.write }}
          unitLabels={labels.unitNames}
          search={(query) => searchIngredientChoicesAction(householdId, query)}
          searchLabels={labels.rows.search}
        />
        {typedAllergy ? <AllergyCheck allergy={typedAllergy} labels={labels.allergy} /> : null}
        <Button type="submit" className="w-full" disabled={pending}>
          {pending ? labels.saving : labels.save}
        </Button>
      </form>
      {recipes.length > 0 ? (
        <div className="space-y-2 border-t border-[var(--wh-border)] pt-3">
          <Select label={labels.orRecipe} name="recipeId" value={recipeId} onChange={(event) => {
              setRecipeId(event.target.value);
              setAllergy(null);
              setAllergyOk(null);
            }}>
            <option value="">{labels.noRecipe}</option>
            {recipes.map((recipe) => (
              <option key={recipe.id} value={recipe.id}>
                {recipe.name}
              </option>
            ))}
          </Select>
          {allergy ? <AllergyCheck allergy={allergy} labels={labels.allergy} onTick={setAllergyOk} /> : null}
          <Button type="button" variant="secondary" className="w-full" disabled={pending || !recipeId} onClick={useRecipe}>
            {labels.useRecipe}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
