import {
  ChefHat,
  ChevronLeft,
  ChevronRight,
  Heart,
  SlidersHorizontal,
  Utensils,
} from "lucide-react";

import { may } from "@wonderhome/core/billing/repository";
import {
  isHouseholdAdmin,
  listMembers,
  signAvatarPaths,
} from "@wonderhome/core/identity/households";
import type { Meal } from "@wonderhome/core/meals/meals";
import type { Translate } from "@wonderhome/core/i18n/translate";
import { listGroceries, type GroceryItem } from "@wonderhome/core/commerce/inventory";
import { listMeals, listRecipeChoices, mealAgenda, recipeSet } from "@wonderhome/core/meals/repository";
import { shiftDay, WEEK_SLOTS, weekCount, weekDays, weekFrom, weekStartOf } from "@wonderhome/core/meals/week";
import { DIETS, isDiet, type Diet } from "@wonderhome/core/meals/diet";
import { pickerDishes } from "@wonderhome/core/meals/recipe-picker";
import { nextOption, weekdayOf, type TemplateOption } from "@wonderhome/core/meals/week-template";
import { listTemplateOptions, planWeekFromTemplate, weekPlanned } from "@wonderhome/core/meals/week-template-repository";
import { listCatalogRecipes, RECIPE_COURSES, type RecipeCourse } from "@wonderhome/core/meals/recipe-catalog";
import { publicEnv } from "@wonderhome/core/config/env";
import type { TranslationKey } from "@wonderhome/core/i18n/translate";
import { AppShell } from "@wonderhome/core/shell/app-shell";
import Link from "@wonderhome/core/ui/quiet-link";

import { ActionRow } from "@wonderhome/core/ui/action-row";
import { IconTile } from "@wonderhome/core/ui/icon-tile";
import { Card } from "@wonderhome/core/ui/card";
import { Badge, PillLink } from "@wonderhome/core/ui/pill";
import { QuoteCard } from "@wonderhome/core/ui/quote-card";
import { SectionHeader } from "@wonderhome/core/ui/section-header";
import { SegmentedControl } from "@wonderhome/core/ui/segmented-control";
import { EmptyState } from "@wonderhome/core/ui/states";

import { AgendaRow } from "../_components/agenda-row";
import {
  AddPreferenceButton,
  EditPreferenceButton,
  AddRecipeButton,
  PlanMealButton,
  SuggestMealButton,
} from "../_components/meal-forms";
import { groceryWords } from "../_lib/grocery-words";
import type { DishTasteLabels } from "./dish-taste";
import type { RecipeShareLabels } from "./recipe-share-button";
import { mealFormLabels, recipePickerLabels } from "../_lib/meal-form-labels";
import { kitchenFor, mealCardView, mealIngredientsLabels, nutrientLine, type Taste } from "./meal-card-view";
import { MealCard, MealCardsProvider, type MealCardsShared } from "./meal-cards";
import { DishIdeas, HouseholdRecipes } from "./recipe-cards";
import { DietSettings } from "./diet-settings";
import { RepeatLastWeek } from "./week-controls";
import { WeekPlanCard, WeekTemplateEditor } from "./week-template";
import { requireSession } from "../_lib/session";
import { dateTimeFormat } from "@wonderhome/core/lib/intl";

export const metadata = { title: "Meals & Cooking" };
export const dynamic = "force-dynamic";

type PreferenceRow = {
  id: string;
  member_id: string | null;
  kind: string;
  subject: string;
};

const SLOT_ORDER = ["breakfast", "lunch", "snack", "dinner"] as const;

/**
 * Meals & Cooking (requirements §19): Plan, Recipes and Preferences.
 *
 * Plan is the week, today first. A meal card shows the meal, its status, who
 * is cooking, and whether the ingredients are in — and a missing essential
 * becomes a shopping dependency, not a note.
 */
export default async function MealsPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string; course?: string; week?: string; food?: string }>;
}) {
  const [{ tab, course, week, food }, session] = await Promise.all([
    searchParams,
    requireSession("/meals"),
  ]);
  const { supabase, membership, viewer, secondary, locale } = session;
  const { t } = locale;
  const householdId = membership.household.id;
  const timezone = membership.household.timezone;
  const now = new Date();
  // The household's own day, and the week (Monday to Sunday) being planned.
  const today = dateTimeFormat("en-CA", { timeZone: timezone }).format(now);
  const weekStart = weekFrom(week, today);
  const weekDates = weekDays(weekStart);
  const thisWeek = weekStartOf(today);

  const entitlementCheck = may(supabase, householdId, "meals.planning");
  const active = tab === "recipes" || tab === "preferences" || tab === "template" ? tab : "plan";
  const shell = {
    active: "more" as const,
    viewer,
    secondary,
    pathname: "/meals",
    back: { href: "/more", label: t("common.back") },
    title: t("meals.title"),
    wide: active === "plan",
  };

  // Meals are read once (performance audit B4): from the earlier of the
  // week's Monday and today (UTC, the agenda's day) onwards. The agenda keeps
  // today on, exactly its own read; the week is its seven days of the rows.
  const utcToday = now.toISOString().slice(0, 10);
  const mealRows = listMeals(supabase, householdId, { from: active === "plan" && weekDates[0]! < utcToday ? weekDates[0] : utcToday });
  // Recipes and the cupboard are each read once (PERF-10): the cards, the pickers
  // and the cookable check share the recipe rows, and the pickers' stock check
  // takes the ids of the groceries already read.
  const recipeReads = recipeSet(supabase, householdId);
  const groceriesRead = listGroceries(supabase, householdId);
  groceriesRead.catch(() => undefined);
  // The plan check runs alongside the reads it gates; a refused plan drops them.
  const reads = Promise.all([
    mealRows.then((meals) => mealAgenda(supabase, householdId, { now, meals })).catch(() => null),
    listMembers(
      supabase,
      householdId,
      membership.household.ownerMemberId,
    ).catch(() => []),
    // The household's own recipes, whole: their cards, their edit forms and the pickers.
    recipeReads.forEdit.catch(() => []),
    supabase
      .from("food_preferences")
      .select("id, member_id, kind, subject")
      .eq("household_id", householdId)
      .order("kind"),
    listRecipeChoices(supabase, householdId, {
      recipes: recipeReads.withIngredients,
      consumableIds: groceriesRead.then((items) => new Set(items.map((item) => item.id))),
    }).catch(() => []),
    // What is at home and on the list, for each meal's shortfall (25-003a).
    groceriesRead.catch(() => [] as GroceryItem[]),
    // WonderHome's own dishes (25-022): the Recipes tab, and the recipe picker in Plan a meal.
    active !== "preferences"
      ? listCatalogRecipes(supabase, publicEnv().NEXT_PUBLIC_SUPABASE_URL).catch(() => [])
      : Promise.resolve([]),
    // The week being planned, past days included, bounded to its seven days.
    active === "plan"
      ? mealRows.then((meals) => meals.filter((meal) => meal.onDate >= weekDates[0]! && meal.onDate <= weekDates[6]!)).catch(() => [] as Meal[])
      : Promise.resolve([] as Meal[]),
    // The week template (the owner, 2026-10-20): its options, and whether WonderHome has planned this week from it.
    active === "plan" || active === "template" ? listTemplateOptions(supabase, householdId).catch(() => [] as TemplateOption[]) : Promise.resolve([] as TemplateOption[]),
    active === "plan" ? weekPlanned(supabase, householdId, weekStart) : Promise.resolve(null),
    // The household's own recipe pictures (25-050), signed in one call as soon as the recipe rows are in.
    recipeReads.forEdit
      .then((rows) => signAvatarPaths(supabase, rows.flatMap((row) => (row.imagePath ? [row.imagePath] : []))))
      .catch(() => new Map<string, string>()),
  ]);
  // Marks a refusal handled when the page returns early; `await reads` below still throws.
  reads.catch(() => undefined);
  const entitlement = await entitlementCheck;
  if (!entitlement.allowed) {
    return (
      <AppShell {...shell}>
        <EmptyState
          icon={Utensils}
          tone="meals"
          title={t("meals.notInPlan")}
          description={entitlement.reason}
        />
      </AppShell>
    );
  }

  const [agenda, members, recipes, preferenceRows, recipeChoices, groceries, catalog, firstWeekMeals, templateOptions, weekRecord, ownPictures] = await reads;
  const adult = membership.memberType === "adult";
  // Each week WonderHome picks from the template and plans it, accepted by
  // default: the first time an adult opens a week not yet past that it has
  // not planned. Only empty slots are filled; the week is claimed once, so a
  // meal someone removed afterwards is not put back.
  let weekMeals = firstWeekMeals;
  let planned = weekRecord ? weekRecord.planned : null;
  if (active === "plan" && adult && templateOptions.length > 0 && weekRecord === false && weekDates[6]! >= today) {
    const filled = await planWeekFromTemplate(supabase, { householdId, week: weekStart, today, timezone, memberId: membership.memberId, once: true }).catch(() => null);
    if (filled) {
      planned = filled.planned;
      if (filled.planned > 0) weekMeals = await listMeals(supabase, householdId, { from: weekDates[0], to: weekDates[6] }).catch(() => firstWeekMeals);
    }
  }
  const meals = weekMeals;
  const words = groceryWords(t, viewer.language);
  // Sharing a household recipe (the owner, 2026-10-20): the whole recipe as a message, and its picture card for WhatsApp.
  const shareWords = {
    timeServes: t("meals.recipe.timeServes", { minutes: "{minutes}", serves: "{serves}" }),
    perServing: t("recipes.share.perServing", { kcal: "{kcal}", protein: "{protein}" }),
    kcalOnly: t("recipes.share.kcalOnly", { kcal: "{kcal}" }),
    needs: t("recipes.share.needs"),
    optional: t("recipes.optional"),
    steps: t("recipes.steps"),
    closing: t("recipes.share.closing"),
    unitNames: words.unitNames,
    language: words.language,
  };
  const shareLabels: RecipeShareLabels = {
    share: t("recipes.share.share"),
    shareLabel: t("recipes.share.shareLabel", { name: "{name}" }),
    title: t("recipes.share.title", { name: "{name}" }),
    lede: t("recipes.share.lede"),
    preview: t("recipes.share.preview"),
    whatsapp: "WhatsApp",
    whatsappMeta: t("recipes.share.whatsappMeta"),
    more: t("recipes.share.more"),
    moreMeta: t("recipes.share.moreMeta"),
    copy: t("recipes.share.copy"),
    copyMeta: t("recipes.share.copyMeta"),
    copied: t("recipes.share.copied"),
    email: t("recipes.share.email"),
    emailMeta: t("recipes.share.emailMeta"),
    picture: t("recipes.share.picture"),
    pictureMeta: t("recipes.share.pictureMeta"),
  };

  const picked = RECIPE_COURSES.includes(course as RecipeCourse) ? (course as RecipeCourse) : null;
  // Veg / Non-veg beside WonderHome's ideas (the owner, 2026-10-20). An egg dish is not veg, so it shows with non-veg.
  const foodFilter = food === "veg" || food === "nonveg" ? food : null;
  const ideas = catalog.filter((dish) => (!picked || dish.course === picked) && (!foodFilter || (foodFilter === "veg" ? dish.diet === "veg" : dish.diet !== "veg")));
  // How many ideas each filter would show, alongside the other filter as it stands (the owner, 2026-10-20: "add counts for each tab").
  const foodMatches = (dish: (typeof catalog)[number], key: "veg" | "nonveg" | null) => !key || (key === "veg" ? dish.diet === "veg" : dish.diet !== "veg");
  const courseCount = (key: RecipeCourse | null) => catalog.filter((dish) => (!key || dish.course === key) && foodMatches(dish, foodFilter)).length;
  const foodCount = (key: "veg" | "nonveg" | null) => catalog.filter((dish) => (!picked || dish.course === picked) && foodMatches(dish, key)).length;
  const countBadge = (count: number, on: boolean) => (
    <span className={`grid min-w-5 shrink-0 place-items-center rounded-full px-1 text-[0.625rem] font-bold ${on ? "bg-[var(--wh-primary-foreground)]/20 text-[var(--wh-primary-foreground)]" : "bg-[var(--wh-surface-muted)] text-[var(--wh-foreground-muted)]"}`}>
      {count}
    </span>
  );
  const ideasHref = (next: { course?: RecipeCourse | null; food?: "veg" | "nonveg" | null }) => {
    const params = new URLSearchParams({ tab: "recipes" });
    const courseKey = next.course === undefined ? picked : next.course;
    const foodKey = next.food === undefined ? foodFilter : next.food;
    if (courseKey) params.set("course", courseKey);
    if (foodKey) params.set("food", foodKey);
    return `/meals?${params.toString()}`;
  };
  const pictureOf = new Map(catalog.map((dish) => [dish.id, dish.imageUrl]));
  // A planned meal shows its dish's real picture: the catalog dish its recipe
  // came from, else the catalog dish of the same name; the tile only when
  // neither has one (the owner, 2026-10-21).
  const catalogPictureByName = new Map(catalog.filter((dish) => dish.imageUrl).map((dish) => [dish.name.trim().toLowerCase(), dish.imageUrl]));
  // A recipe's own picture comes first (25-050), else its catalog dish's.
  const recipePicture = (recipe: { imagePath: string | null; catalogRecipeId: string | null }): string | null =>
    (recipe.imagePath ? (ownPictures.get(recipe.imagePath) ?? null) : null) ?? (recipe.catalogRecipeId ? (pictureOf.get(recipe.catalogRecipeId) ?? null) : null);
  const mealPicture = (meal: Meal): string | null => {
    const own = meal.recipe ? recipes.find((recipe) => recipe.id === meal.recipe!.id) : undefined;
    const fromRecipe = own ? recipePicture(own) : null;
    return fromRecipe ?? catalogPictureByName.get(meal.name.trim().toLowerCase()) ?? catalogPictureByName.get((meal.recipe?.name ?? "").trim().toLowerCase()) ?? null;
  };
  const allPreferences = (preferenceRows.data as PreferenceRow[] | null) ?? [];
  // A diet has its own section and its own picker; the list below is everything else.
  const preferences = allPreferences.filter((preference) => preference.kind !== "diet");
  const dietOf = (memberId: string | null): Diet | null => {
    const subject = allPreferences.find((preference) => preference.kind === "diet" && preference.member_id === memberId)?.subject;
    return isDiet(subject) ? subject : null;
  };
  const familyDiet = dietOf(null);
  // Each dish's likes and dislikes (the owner, 2026-10-21): the viewer's own taste for its buttons, and who else likes it.
  const tasteKey = (dish: string) => dish.trim().toLowerCase();
  const myTaste = new Map<string, "like" | "dislike">();
  const likedBy = new Map<string, string[]>();
  for (const preference of allPreferences) {
    if (preference.kind !== "preference" && preference.kind !== "dislike") continue;
    const key = tasteKey(preference.subject);
    if (preference.member_id === membership.memberId) myTaste.set(key, preference.kind === "preference" ? "like" : "dislike");
    if (preference.kind === "preference" && preference.member_id) {
      const name = members.find((member) => member.id === preference.member_id)?.displayName;
      if (name) likedBy.set(key, [...(likedBy.get(key) ?? []), name]);
    }
  }
  const tasteLabels: DishTasteLabels = { like: t("meals.taste.like"), dislike: t("meals.taste.dislike"), failed: t("meals.taste.failed") };
  const taste = (dish: string): Taste => ({ taste: myTaste.get(tasteKey(dish)) ?? null, likedBy: likedBy.has(tasteKey(dish)) ? t("meals.taste.likedBy", { names: likedBy.get(tasteKey(dish))!.join(", ") }) : null });
  const nameOf = (id: string | null) =>
    members.find((member) => member.id === id)?.displayName ?? null;
  const admin = isHouseholdAdmin(membership);
  const memberOptions = members.map((member) => ({
    id: member.id,
    displayName: member.displayName,
  }));
  // For attaching to an already-planned meal — every recipe is offered,
  // since that flow has no availability signal of its own to prioritise by.
  const recipeOptions = recipes.map((recipe) => ({
    id: recipe.id,
    name: recipe.name,
  }));
  const formLabels = mealFormLabels(t, words.unitNames);
  const dietWords = Object.fromEntries(DIETS.map((diet) => [diet, t(`meals.diet.${diet}` as TranslationKey)])) as Record<Diet, string>;
  const pickerLabels = recipePickerLabels(t, dietWords);
  const dishes = pickerDishes(recipeChoices, catalog);
  const dietPeople = members.flatMap((member) => {
    const diet = dietOf(member.id);
    return diet ? [{ name: member.displayName, diet }] : [];
  });
  const allergies = allPreferences
    .filter((preference) => preference.kind === "allergy" || preference.kind === "medical")
    .flatMap((preference) => (preference.member_id === null ? [{ name: null, food: preference.subject }] : nameOf(preference.member_id) ? [{ name: nameOf(preference.member_id), food: preference.subject }] : []));
  const plan = { dishes, familyDiet, people: dietPeople, allergies, pickerLabels };

  const kitchen = active === "plan" ? kitchenFor(meals, groceries) : [];
  // Sent once for every meal on the page (`meal-cards.tsx`).
  const mealShared: MealCardsShared = {
    householdId,
    members: memberOptions,
    recipes: recipeOptions,
    kitchen,
    labels: formLabels,
    tasteLabels,
    ingredientsLabels: mealIngredientsLabels(t, formLabels, words.language),
    words: { language: words.language, unitWords: words.unitWords },
    viewRecipe: t("meals.card.viewRecipe"),
    templatePick: t("meals.template.pick"),
    chooseAgain: {
      action: t("meals.template.chooseAgain"),
      working: t("meals.template.choosing"),
      label: Object.fromEntries(SLOT_ORDER.map((slot) => [slot, t("meals.template.chooseAgainLabel", { slot: formLabels.slots[slot] })])),
    },
  };

  const tomorrow = shiftDay(today, 1);
  const dayWords = (date: Date) => dateTimeFormat(viewer.language, { weekday: "long", day: "numeric", month: "short", timeZone: "UTC" }).format(date);
  const days = weekDates.map((key) => {
    const date = new Date(`${key}T12:00:00Z`);
    return {
      key,
      past: key < today,
      label: key === today ? `${t("meals.today")} · ${dayWords(date)}` : key === tomorrow ? `${t("meals.tomorrow")} · ${dayWords(date)}` : dayWords(date),
      meals: meals
        .filter((meal) => meal.onDate === key)
        .sort(
          (a, b) => SLOT_ORDER.indexOf(a.slot) - SLOT_ORDER.indexOf(b.slot),
        ),
    };
  });

  const count = weekCount(weekDates, meals, today);
  const weekLabel = t("meals.week.label", { date: dateTimeFormat(viewer.language, { day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(`${weekStart}T12:00:00Z`)) });

  return (
    <AppShell {...shell}>
      <div className="space-y-5">
        <header className="wh-rise flex flex-wrap items-end justify-between gap-3">
          <div className="hidden lg:block">
            <h1 className="text-[1.625rem] font-bold tracking-tight sm:text-3xl">
              {t("meals.title")}
            </h1>
            <p className="text-sm text-[var(--wh-foreground-muted)]">
              {t("meals.lede")}
            </p>
          </div>
          <div className="flex w-full flex-wrap items-center gap-2 lg:w-auto">
            {active === "recipes" ? (
              <AddRecipeButton householdId={householdId} labels={formLabels} />
            ) : active === "preferences" || active === "template" ? null : (
              <>
                <SuggestMealButton householdId={householdId} labels={formLabels} />
                <PlanMealButton
                  householdId={householdId}
                  members={memberOptions}
                  recipes={recipeChoices}
                  {...plan}
                  labels={formLabels}
                />
              </>
            )}
          </div>
        </header>

        {/* Plan, Recipes and Template as tabs; Preferences as a named icon to their right
            (the owner, 2026-10-21: "remove preferences tab, instead put it as an icon on the
            right of template tab"), filled while it is open. */}
        <div className="flex items-center gap-2">
          <SegmentedControl
            className="mx-0 min-w-0 flex-1 px-0"
            label={t("meals.view")}
            active={active}
            segments={[
              {
                key: "plan",
                label: t("meals.tab.plan"),
                href: "/meals",
                count: agenda?.meals.length,
              },
              {
                key: "recipes",
                label: t("meals.tab.recipes"),
                href: "/meals?tab=recipes",
                count: recipes.length,
              },
              // The week template is a tab of its own, named (the owner, 2026-10-21:
              // "show Template tab instead with label"), not an icon in the header.
              {
                key: "template",
                label: t("meals.tab.templateShort"),
                href: "/meals?tab=template",
              },
            ]}
          />
          <Link
            href={active === "preferences" ? "/meals" : "/meals?tab=preferences"}
            scroll={false}
            aria-current={active === "preferences" ? "page" : undefined}
            aria-label={preferences.length > 0 ? `${t("meals.tab.preferences")} (${preferences.length})` : t("meals.tab.preferences")}
            title={t("meals.tab.preferences")}
            className={
              active === "preferences"
                ? "relative grid size-11 shrink-0 place-items-center rounded-full bg-[var(--wh-primary)] text-[var(--wh-primary-foreground)] shadow-[var(--wh-shadow-primary)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--wh-primary)]"
                : "relative grid size-11 shrink-0 place-items-center rounded-full bg-[var(--wh-surface-muted)] text-[var(--wh-foreground-muted)] hover:text-[var(--wh-foreground)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--wh-primary)]"
            }
          >
            <SlidersHorizontal aria-hidden className="size-5" />
            {preferences.length > 0 ? (
              <span aria-hidden className="absolute -top-0.5 -right-0.5 grid min-w-5 place-items-center rounded-full bg-[var(--wh-surface)] px-1 text-[0.625rem] font-bold text-[var(--wh-foreground-muted)] shadow-[var(--wh-shadow-card)]">
                {preferences.length}
              </span>
            ) : null}
          </Link>
        </div>

        {active === "plan" ? (
          <MealCardsProvider shared={mealShared}>
            {agenda && agenda.meals.length > 0 ? (
              <section>
                <SectionHeader
                  title={t("meals.aboutToGoWrong")}
                  count={agenda.meals.length}
                />
                <Card className="p-2">
                  <ul className="divide-y divide-[var(--wh-border)]">
                    {agenda.meals.map((item) => (
                      <AgendaRow
                        key={item.subjectKey}
                        item={item}
                        href="/meals"
                      />
                    ))}
                  </ul>
                </Card>
              </section>
            ) : null}

            {/* The week (the owner, 2026-10-20: weekly meal planning): every day's breakfast, lunch and dinner, an empty slot one tap from planned. */}
            <section aria-label={weekLabel} className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1">
                  <Link href={`/meals?week=${shiftDay(weekStart, -7)}`} aria-label={t("meals.week.previous")} className="grid size-11 place-items-center rounded-full text-[var(--wh-foreground-muted)] hover:bg-[var(--wh-surface-muted)] focus-visible:outline-2 focus-visible:outline-[var(--wh-primary)]" scroll={false}>
                    <ChevronLeft aria-hidden className="size-5" />
                  </Link>
                  <div className="min-w-0 px-1">
                    <h2 className="text-base font-semibold">{weekStart === thisWeek ? t("meals.week.thisWeek") : weekLabel}</h2>
                    <p className="text-xs text-[var(--wh-foreground-muted)]">{t("meals.week.planned", { planned: count.planned, total: count.total })}</p>
                  </div>
                  <Link href={`/meals?week=${shiftDay(weekStart, 7)}`} aria-label={t("meals.week.next")} className="grid size-11 place-items-center rounded-full text-[var(--wh-foreground-muted)] hover:bg-[var(--wh-surface-muted)] focus-visible:outline-2 focus-visible:outline-[var(--wh-primary)]" scroll={false}>
                    <ChevronRight aria-hidden className="size-5" />
                  </Link>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {weekStart !== thisWeek ? (
                    <PillLink href="/meals" tone="quiet" scroll={false}>
                      {t("meals.week.backToThis")}
                    </PillLink>
                  ) : null}
                  {weekDates[6]! >= today ? (
                    <RepeatLastWeek
                      householdId={householdId}
                      week={weekStart}
                      labels={{ action: t("meals.week.repeat"), working: t("meals.week.repeating"), copied: t("meals.week.copied", { count: "{count}" }), copiedOne: t("meals.week.copiedOne"), none: t("meals.week.copyNone"), leftOut: t("meals.week.leftOut", { names: "{names}" }) }}
                    />
                  ) : null}
                </div>
              </div>
              {weekDates[6]! >= today ? (
                <WeekPlanCard
                  householdId={householdId}
                  week={weekStart}
                  hasTemplate={templateOptions.length > 0}
                  canEdit={adult}
                  planned={planned}
                  labels={{
                    title: weekStart === thisWeek ? t("meals.template.planTitle") : t("meals.template.planTitleWeek", { date: weekLabel }),
                    planned: t("meals.template.planned", { count: "{count}" }),
                    plannedOne: t("meals.template.plannedOne"),
                    plannedNone: t("meals.template.plannedNone"),
                    fill: t("meals.template.fill"),
                    filling: t("meals.template.filling"),
                    filled: t("meals.template.filled", { count: "{count}" }),
                    filledOne: t("meals.template.filledOne"),
                    filledNone: t("meals.template.filledNone"),
                    setUp: t("meals.template.setUp"),
                    setUpLede: t("meals.template.setUpLede"),
                  }}
                />
              ) : null}
              <div className="grid gap-4 lg:grid-cols-2 xl:grid-cols-3">
                {days
                  .filter((day) => !day.past || day.meals.length > 0)
                  .map((day) => {
                    const slots = [...WEEK_SLOTS, ...(day.meals.some((meal) => meal.slot === "snack") ? (["snack"] as const) : [])].sort((a, b) => SLOT_ORDER.indexOf(a) - SLOT_ORDER.indexOf(b));
                    return (
                      <section key={day.key} className={day.past ? "opacity-70" : undefined}>
                        <SectionHeader title={day.label} count={day.meals.length || undefined} />
                        <div className="space-y-2">
                          {slots.map((slot) => {
                            const planned = day.meals.filter((meal) => meal.slot === slot);
                            if (planned.length > 0)
                              return planned.map((meal) => (
                                <MealCard
                                  key={meal.id}
                                  view={mealCardView({
                                    t,
                                    timezone,
                                    meal,
                                    picture: mealPicture(meal),
                                    cook: nameOf(meal.cookMemberId),
                                    slotName: formLabels.slots[meal.slot],
                                    groceries,
                                    kitchen,
                                    taste: taste(meal.recipe?.name ?? meal.name),
                                    chooseAgain: meal.origin === "week_template" && nextOption({ options: templateOptions, weekday: weekdayOf(meal.onDate), slot: meal.slot, current: meal.recipe?.id ?? null }) !== null,
                                  })}
                                />
                              ));
                            if (day.past) return null;
                            return (
                              <PlanMealButton
                                key={slot}
                                householdId={householdId}
                                members={memberOptions}
                                recipes={recipeChoices}
                                {...plan}
                                labels={formLabels}
                                trigger="slot"
                                slot={slot}
                                onDate={day.key}
                                triggerLabel={t("meals.week.planSlot", { slot: formLabels.slots[slot], day: day.label })}
                              />
                            );
                          })}
                        </div>
                      </section>
                    );
                  })}
              </div>
            </section>
          </MealCardsProvider>
        ) : null}

        {active === "template" ? (
          <WeekTemplateEditor
            householdId={householdId}
            canEdit={adult}
            options={templateOptions}
            picker={{ ...plan, allergyLabels: formLabels.allergy }}
            labels={{
              title: t("meals.template.title"),
              lede: t("meals.template.lede"),
              add: t("meals.template.add"),
              addTitle: t("meals.template.addTitle"),
              addLede: t("meals.template.addLede"),
              editTitle: t("meals.template.editTitle"),
              days: t("meals.template.days"),
              every: t("meals.template.every"),
              weekdays: t("meals.template.weekdays"),
              weekend: t("meals.template.weekend"),
              day: t("meals.template.day"),
              meal: t("meals.template.meal"),
              save: t("meals.template.save"),
              saving: t("meals.template.saving"),
              remove: t("meals.template.remove"),
              removeLabel: t("meals.template.removeLabel", { name: "{name}", day: "{day}", slot: "{slot}" }),
              editLabel: t("meals.template.editLabel", { name: "{name}", day: "{day}", slot: "{slot}" }),
              added: t("meals.template.added"),
              pickDish: t("meals.template.pickDish"),
              emptyTitle: t("meals.template.emptyTitle"),
              emptyLede: t("meals.template.emptyLede"),
              adultsOnly: t("meals.template.adultsOnly"),
              slotEmpty: t("meals.template.slotEmpty"),
              addToSlot: t("meals.template.addToSlot", { slot: "{slot}" }),
              // Monday first; 2026-10-19 is a Monday.
              dayNames: Array.from({ length: 7 }, (_, index) => dateTimeFormat(viewer.language, { weekday: "long", timeZone: "UTC" }).format(new Date(Date.UTC(2026, 9, 19 + index, 12)))),
              slots: formLabels.slots,
            }}
          />
        ) : null}

        {active === "recipes" ? (
          <>
            <section>
              <SectionHeader title={t("recipes.yours")} count={recipes.length} />
              {recipes.length === 0 ? (
                <Card className="flex items-start gap-3 p-4">
                  <IconTile icon={ChefHat} tone="meals" />
                  <p className="text-sm text-[var(--wh-foreground-muted)]">{t("recipes.yoursEmpty")}</p>
                </Card>
              ) : (
                <HouseholdRecipes
                  householdId={householdId}
                  labels={formLabels}
                  tasteLabels={tasteLabels}
                  shareLabels={shareLabels}
                  share={shareWords}
                  recipes={recipes.map((recipe) => ({
                    recipe,
                    picture: recipePicture(recipe),
                    ownPicture: recipe.imagePath ? (ownPictures.get(recipe.imagePath) ?? null) : null,
                    timeServes: t("meals.recipe.timeServes", { minutes: recipe.totalMinutes, serves: recipe.serves }),
                    nutrients:
                      recipe.caloriesPerServing !== null
                        ? nutrientLine(t, { kcal: recipe.caloriesPerServing, protein: recipe.proteinGrams, carbs: recipe.carbsGrams, fat: recipe.fatGrams })
                        : null,
                    taste: taste(recipe.name),
                  }))}
                />
              )}
            </section>

            {catalog.length > 0 ? (
              <section className="space-y-3">
                <SectionHeader
                  title={t("recipes.ideas")}
                  count={ideas.length}
                />
                <p className="-mt-2 text-sm text-[var(--wh-foreground-muted)]">{t("recipes.ideasLede")}</p>
                <div role="group" aria-label={t("recipes.food.label")} className="inline-flex gap-0.5 rounded-[var(--wh-radius-pill)] bg-[var(--wh-surface-muted)] p-0.5">
                  {/* All · Veg · Non-veg (the owner, 2026-10-20): one picked at a time, All by default. */}
                  {([null, "veg", "nonveg"] as const).map((key) => {
                    const on = foodFilter === key;
                    return (
                      <Link
                        key={key ?? "all"}
                        href={ideasHref({ food: key })}
                        scroll={false}
                        aria-current={on ? "true" : undefined}
                        className={`inline-flex min-h-9 items-center gap-1.5 rounded-[var(--wh-radius-pill)] px-3 text-xs font-semibold transition-colors ${on ? "bg-[var(--wh-primary)] text-[var(--wh-primary-foreground)]" : "text-[var(--wh-foreground-muted)] hover:bg-[var(--wh-surface)]"}`}
                      >
                        {/* The mark Indian packs use: a green dot for veg, a brown one (the Meals tone) for non-veg — beside the word, never instead of it. */}
                        {key ? (
                          <span aria-hidden className={`grid size-3 place-items-center rounded-[2px] border ${key === "veg" ? "border-[var(--wh-handled)]" : "border-[var(--wh-tone-meals)]"}`}>
                            <span className={`size-1.5 rounded-full ${key === "veg" ? "bg-[var(--wh-handled)]" : "bg-[var(--wh-tone-meals)]"}`} />
                          </span>
                        ) : null}
                        {key === null ? t("recipes.course.all") : t(key === "veg" ? "recipes.food.veg" : "recipes.food.nonveg")}
                        {countBadge(foodCount(key), on)}
                      </Link>
                    );
                  })}
                </div>
                <nav aria-label={t("recipes.course")} className="-mx-1 flex flex-wrap gap-2 px-1">
                  {[null, ...RECIPE_COURSES].map((key) => {
                    const on = key === picked;
                    return (
                      <PillLink
                        key={key ?? "all"}
                        href={ideasHref({ course: key })}
                        tone={on ? "primary" : "quiet"}
                        aria-current={on ? "page" : undefined}
                        scroll={false}
                      >
                        {key ? t(`recipes.course.${key}`) : t("recipes.course.all")}
                        {countBadge(courseCount(key), on)}
                      </PillLink>
                    );
                  })}
                </nav>
                {ideas.length === 0 ? (
                  <Card className="p-4 text-sm text-[var(--wh-foreground-muted)]">{t("recipes.courseEmpty")}</Card>
                ) : (
                  <DishIdeas
                    householdId={householdId}
                    tasteLabels={tasteLabels}
                    dishes={ideas.map((dish) => ({
                      id: dish.id,
                      slug: dish.slug,
                      name: dish.name,
                      imageUrl: dish.imageUrl,
                      facts: [t("recipes.minutes", { minutes: dish.prepMinutes + dish.cookMinutes }), t("recipes.serves", { serves: dish.serves }), t(`recipes.diet.${dish.diet}`)].join(" · "),
                      kcal: dish.caloriesPerServing !== null ? t("recipes.kcal", { kcal: dish.caloriesPerServing }) : null,
                      taste: taste(dish.name),
                    }))}
                  />
                )}
              </section>
            ) : recipes.length === 0 ? (
              <EmptyState
                icon={ChefHat}
                tone="meals"
                title={t("meals.recipes.emptyTitle")}
                description={t("meals.recipes.emptyLede")}
                action={<AddRecipeButton householdId={householdId} labels={formLabels} />}
              />
            ) : null}
          </>
        ) : null}

        {active === "preferences" ? (
          <DietSettings
            householdId={householdId}
            family={familyDiet}
            people={members.map((member) => ({
              memberId: member.id,
              name: member.displayName,
              diet: dietOf(member.id),
              canEdit: admin || member.id === membership.memberId,
            }))}
            labels={{
              title: t("meals.diet.title"),
              lede: t("meals.diet.lede"),
              family: t("meals.diet.family"),
              notSet: t("meals.diet.notSet"),
              diets: dietWords,
              dietOf: t("meals.diet.dietOf", { name: "{name}" }),
              saved: t("meals.diet.saved"),
            }}
          />
        ) : null}

        {active === "preferences" ? (
          preferences.length === 0 ? (
            <EmptyState
              icon={Heart}
              tone="people"
              title={t("meals.prefs.emptyTitle")}
              description={t("meals.prefs.emptyLede")}
              action={
                <AddPreferenceButton
                  householdId={householdId}
                  currentMemberId={membership.memberId}
                  admin={admin}
                  members={memberOptions}
                  labels={formLabels}
                />
              }
            />
          ) : (
            // Add preference sits on the list it adds to, not in the page header
            // (the owner, 2026-10-21: "remove add preference button from top").
            <section>
              <SectionHeader
                title={t("meals.tab.preferences")}
                count={preferences.length}
                action={
                  <AddPreferenceButton
                    householdId={householdId}
                    currentMemberId={membership.memberId}
                    admin={admin}
                    members={memberOptions}
                    labels={formLabels}
                  />
                }
              />
              <Card className="p-2">
                <ul className="divide-y divide-[var(--wh-border)]">
                  {preferences.map((preference) => (
                    <ActionRow
                      key={preference.id}
                      icon={Heart}
                      tone={
                        preference.kind === "allergy" ||
                        preference.kind === "medical"
                          ? "risk"
                          : "people"
                      }
                      title={preference.subject}
                      meta={nameOf(preference.member_id) ?? t("meals.wholeHousehold")}
                      action={
                        <div className="flex items-center gap-1.5">
                          <Badge
                            tone={
                              preference.kind === "allergy" ||
                              preference.kind === "medical"
                                ? "risk"
                                : "neutral"
                            }
                          >
                            {preferenceKindWords(t, preference.kind)}
                          </Badge>
                          {admin || preference.member_id === null || preference.member_id === membership.memberId ? (
                            <EditPreferenceButton
                              householdId={householdId}
                              members={admin ? memberOptions : memberOptions.filter((member) => member.id === membership.memberId)}
                              preference={{ id: preference.id, memberId: preference.member_id, kind: preference.kind, subject: preference.subject }}
                              labels={formLabels}
                            />
                          ) : null}
                        </div>
                      }
                    />
                  ))}
                </ul>
              </Card>
            </section>
          )
        ) : null}

        <QuoteCard>{t("meals.quote")}</QuoteCard>
      </div>
    </AppShell>
  );
}

const PREFERENCE_KIND_KEYS = {
  allergy: "meals.prefKind.allergy",
  medical: "meals.prefKind.medical",
  ethical: "meals.prefKind.ethical",
  dislike: "meals.prefKind.dislike",
  preference: "meals.prefKind.preference",
  diet: "meals.prefKind.diet",
} as const;

/** A preference's kind in the reader's words; a kind the catalog does not know is shown as stored. */
function preferenceKindWords(t: Translate, kind: string): string {
  const key = PREFERENCE_KIND_KEYS[kind as keyof typeof PREFERENCE_KIND_KEYS];
  return key ? t(key) : kind;
}
