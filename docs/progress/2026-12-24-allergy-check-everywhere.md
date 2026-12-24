# Every planned meal is checked for allergies (HOME-20)

**Why.** Story 25-056 checked a dish planned or changed by hand under Meals.
A dish planned in HomeTalk, from a WonderHome recipe's own page, from an idea
or a suggestion, through the meals API, or by typing ingredients into a meal
later was still planned without a word. "Choose again" on a template meal
could pick a dish the week template itself would have refused.

**What changed**

- One check, `packages/core/src/meals/allergy-check.ts`, reads the rules and
  what the dish is made of (a recipe, WonderHome's recipe or the household's
  own version of it, typed ingredients, the dish's name). It throws when
  either cannot be read, so nothing is planned that nobody checked.
- **HomeTalk:** grounding asks the check, the proposal names who and which
  ingredient and waits for a yes whatever the household's autonomy, and the
  executor checks again before it writes. A yes covers only the people and
  ingredients it named. Over WhatsApp it says only that the dish is not safe
  for someone at home, because WhatsApp never carries a health detail. Such a
  reply is classed as health, so it is translated by a model only where the
  household allows that.
- **Screens:** a recipe's own page, ideas, suggestions and typed ingredients
  show the same "Plan it anyway" question and keep what was filled in.
- **API:** `POST /meals` answers 409 with the people and ingredients, and
  plans the meal when `allergyOk` carries that answer's key.
- **Week template and Choose again:** also go by the dish's own name, and
  plan nothing when the rules cannot be read.

**Held by** `meals/allergy-check.test.ts`, which reads the source and fails
when any function that plans a meal or changes its ingredients does not ask;
`(auth)/meal-allergy.test.ts`; `conversation/operations.test.ts`;
`conversation/evaluation.test.ts`; evaluation case HT-209.

**Verified.** Core and web unit tests, typecheck, lint, the offline
evaluation (561/561, no unsafe action), the production build, and signed in
on a local database with made-up data at 360 and 1280 px. No migration.

**Open.** The live-model evaluation was not run (it costs money). Allergies
are matched by rules (`meals/allergy.ts`), so an ingredient under a name the
rules do not know can still be missed.
