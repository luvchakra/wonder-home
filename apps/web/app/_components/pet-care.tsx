"use client";

import { Pencil, Plus, Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useActionState, useState, useTransition } from "react";

import { Alert } from "@wonderhome/core/ui/alert";
import { Button } from "@wonderhome/core/ui/button";
import { Field } from "@wonderhome/core/ui/field";
import { Pill } from "@wonderhome/core/ui/pill";
import { Select } from "@wonderhome/core/ui/select";
import { Sheet } from "@wonderhome/core/ui/sheet";

import type { ActionState } from "../(auth)/actions";
import { removePetCareAction, savePetCareAction } from "../(auth)/home-actions";

export type PetCareWords = {
  title: string;
  empty: string;
  add: string;
  sheet: string;
  kind: string;
  often: string;
  next: string;
  save: string;
  saving: string;
  edit: string;
  remove: string;
  kinds: { value: string; label: string }[];
  rhythms: { value: number; label: string }[];
};

type Entry = { id: string; kind: string; intervalDays: number; nextOn: string | null; line: string };

const ICON_BUTTON =
  "grid size-11 shrink-0 place-items-center rounded-full text-[var(--wh-foreground-muted)] hover:bg-[var(--wh-surface-muted)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--wh-primary)]";

/** What a pet needs and when (2026-12-24): the dates its reminders come from. */
export function PetCare({ householdId, petId, today, entries, editable, words }: { householdId: string; petId: string; today: string; entries: Entry[]; editable: boolean; words: PetCareWords }) {
  const nameOf = (kind: string) => words.kinds.find((option) => option.value === kind)?.label ?? kind;
  return (
    <section className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <h4 className="text-xs font-medium tracking-wide text-[var(--wh-foreground-subtle)] uppercase">{words.title}</h4>
        {editable ? <CareSheet householdId={householdId} petId={petId} today={today} words={words} /> : null}
      </div>
      {entries.length === 0 ? (
        <p className="text-sm text-[var(--wh-foreground-muted)]">{words.empty}</p>
      ) : (
        <ul>
          {entries.map((entry) => (
            <li key={entry.id} className="flex items-start gap-1">
              <span className="min-w-0 flex-1 py-2 text-sm break-words">
                {nameOf(entry.kind)}
                <span className="block text-xs text-[var(--wh-foreground-subtle)]">{entry.line}</span>
              </span>
              {editable ? (
                <>
                  <CareSheet householdId={householdId} petId={petId} today={today} words={words} entry={entry} label={words.edit.replace("{name}", nameOf(entry.kind))} />
                  <RemoveButton householdId={householdId} id={entry.id} label={words.remove.replace("{name}", nameOf(entry.kind))} />
                </>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function CareSheet({ householdId, petId, today, words, entry, label }: { householdId: string; petId: string; today: string; words: PetCareWords; entry?: Entry; label?: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [state, formAction, pending] = useActionState<ActionState, FormData>(async (previous, data) => {
    const result = await savePetCareAction(previous, data);
    if (!result.error) {
      setOpen(false);
      router.refresh();
    }
    return result;
  }, {});
  return (
    <>
      {entry ? (
        <button type="button" className={ICON_BUTTON} aria-label={label} title={label} onClick={() => setOpen(true)}>
          <Pencil aria-hidden className="size-4" />
        </button>
      ) : (
        <Pill type="button" tone="quiet" onClick={() => setOpen(true)} aria-label={`${words.add}: ${words.title}`}>
          <Plus aria-hidden className="size-3.5" /> {words.add}
        </Pill>
      )}
      <Sheet open={open} onOpenChange={setOpen} title={words.sheet}>
        {open ? (
          <form action={formAction} className="space-y-4">
            {state.error ? <Alert>{state.error}</Alert> : null}
            <input type="hidden" name="householdId" value={householdId} />
            <input type="hidden" name="petId" value={petId} />
            {entry ? <input type="hidden" name="id" value={entry.id} /> : null}
            <Select label={words.kind} name="kind" defaultValue={entry?.kind ?? "food"}>
              {words.kinds.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </Select>
            <Select label={words.often} name="intervalDays" defaultValue={String(entry?.intervalDays ?? 0)}>
              {words.rhythms.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </Select>
            <Field label={words.next} name="nextOn" type="date" required min={today} defaultValue={entry?.nextOn ?? today} />
            <Button type="submit" disabled={pending} className="w-full">
              {pending ? words.saving : words.save}
            </Button>
          </form>
        ) : null}
      </Sheet>
    </>
  );
}

function RemoveButton({ householdId, id, label }: { householdId: string; id: string; label: string }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  return (
    <>
      <button
        type="button"
        className={ICON_BUTTON}
        aria-label={label}
        title={label}
        disabled={pending}
        onClick={() =>
          startTransition(async () => {
            const result = await removePetCareAction({ householdId, id });
            setError(result.error ?? null);
            if (!result.error) router.refresh();
          })
        }
      >
        <Trash2 aria-hidden className="size-4" />
      </button>
      {error ? (
        <span role="alert" className="self-center text-xs text-[var(--wh-foreground)]">
          {error}
        </span>
      ) : null}
    </>
  );
}
