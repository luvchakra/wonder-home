import type { SupabaseClient } from "@supabase/supabase-js";

import { ApiError } from "../api/errors";
import type { HomeAssessment } from "./assessment";
import { maintenanceAgenda, type AssetCategory, type HomeAsset } from "./assets";
import { householdDay } from "./household-day";
import { assessLaundry, type LaundryNeed, type LaundryState } from "./laundry";
import { petAgenda, type Pet, type PetCareKind, type PetCareNeed } from "./pets";
import { assessServiceRequest, openRequestAssetIds, transition, type ServiceRequest, type ServiceStatus } from "./services";
import type { DeviceSignal, SignalKind } from "./signals";
import { dryingConditions, type DryingConditions, type WeatherWindow } from "./weather";
import { householdWeather, type HouseholdWeather } from "./weather-service";
import { invalidatesContext } from "../context/invalidation";
import { signAvatarPaths } from "../identity/households";
import { listPetPreferences } from "./pet-preferences";

/**
 * Reading and writing the home domain (module 13).
 *
 * Every query goes through the caller's own Supabase client, so RLS applies to
 * the read as well as the write. Nothing here uses the service role: a
 * household's maintenance history is exactly the kind of data that should never
 * be fetched with a key that ignores who is asking.
 */

type Row = Record<string, unknown>;

export async function listAssets(supabase: SupabaseClient, householdId: string): Promise<HomeAsset[]> {
  const { data, error } = await supabase
    .from("home_assets")
    .select(
      "id, name, category, location, service_interval_days, last_serviced_on, warranty_expires_on, amc_expires_on, responsible_member_id, status",
    )
    .eq("household_id", householdId)
    .order("name", { ascending: true });

  if (error) throw new Error(`listAssets failed: ${error.code ?? "unknown"}`);
  return (data ?? []).map(toAsset);
}

function toAsset(row: Row): HomeAsset {
  return {
    id: row.id as string,
    name: row.name as string,
    category: row.category as AssetCategory,
    location: (row.location as string | null) ?? null,
    serviceIntervalDays: (row.service_interval_days as number | null) ?? null,
    lastServicedOn: (row.last_serviced_on as string | null) ?? null,
    warrantyExpiresOn: (row.warranty_expires_on as string | null) ?? null,
    amcExpiresOn: (row.amc_expires_on as string | null) ?? null,
    responsibleMemberId: (row.responsible_member_id as string | null) ?? null,
    status: row.status as HomeAsset["status"],
  };
}

export type CreateAssetInput = {
  householdId: string;
  name: string;
  category?: AssetCategory;
  location?: string | null;
  serviceIntervalDays?: number | null;
  lastServicedOn?: string | null;
  warrantyExpiresOn?: string | null;
  amcExpiresOn?: string | null;
  responsibleMemberId?: string | null;
};

async function createAssetImpl(
  supabase: SupabaseClient,
  input: CreateAssetInput,
): Promise<{ id: string }> {
  const { data, error } = await supabase
    .from("home_assets")
    .insert({
      household_id: input.householdId,
      name: input.name,
      category: input.category ?? "appliance",
      location: input.location ?? null,
      service_interval_days: input.serviceIntervalDays ?? null,
      last_serviced_on: input.lastServicedOn ?? null,
      warranty_expires_on: input.warrantyExpiresOn ?? null,
      amc_expires_on: input.amcExpiresOn ?? null,
      responsible_member_id: input.responsibleMemberId ?? null,
    })
    .select("id")
    .single();

  if (error) {
    // 42501 is RLS refusing the write; 23503 is the trigger catching a member
    // who belongs to a different household. Both are the caller's mistake, and
    // neither should surface as a 500.
    if (error.code === "42501") {
      throw ApiError.forbidden("Only a household administrator can add an asset.");
    }
    if (error.code === "23503") {
      throw ApiError.badRequest("That member is not part of this household.");
    }
    throw new Error(`createAsset failed: ${error.code ?? "unknown"}`);
  }

  return { id: (data as Row).id as string };
}

export async function listServiceRequests(
  supabase: SupabaseClient,
  householdId: string,
): Promise<ServiceRequest[]> {
  const { data, error } = await supabase
    .from("service_requests")
    .select(
      "id, asset_id, subject, provider_name, provider_contact, status, scheduled_for, next_action, next_action_by, updated_at",
    )
    .eq("household_id", householdId)
    .order("updated_at", { ascending: false });

  if (error) throw new Error(`listServiceRequests failed: ${error.code ?? "unknown"}`);

  return (data ?? []).map((row) => ({
    id: row.id as string,
    assetId: (row.asset_id as string | null) ?? null,
    subject: row.subject as string,
    providerName: (row.provider_name as string | null) ?? null,
    providerContact: (row.provider_contact as string | null) ?? null,
    status: row.status as ServiceStatus,
    scheduledFor: row.scheduled_for ? new Date(row.scheduled_for as string) : null,
    nextAction: (row.next_action as string | null) ?? null,
    nextActionBy: (row.next_action_by as ServiceRequest["nextActionBy"]) ?? null,
    updatedAt: new Date(row.updated_at as string),
  }));
}

export type CreateServiceRequestInput = {
  householdId: string;
  assetId?: string | null;
  subject: string;
  providerName?: string | null;
  providerContact?: string | null;
  nextAction?: string | null;
  nextActionBy?: "household" | "provider" | null;
};

async function createServiceRequestImpl(
  supabase: SupabaseClient,
  input: CreateServiceRequestInput,
): Promise<{ id: string }> {
  const { data, error } = await supabase
    .from("service_requests")
    .insert({
      household_id: input.householdId,
      asset_id: input.assetId ?? null,
      subject: input.subject,
      provider_name: input.providerName ?? null,
      provider_contact: input.providerContact ?? null,
      next_action: input.nextAction ?? null,
      next_action_by: input.nextActionBy ?? null,
    })
    .select("id")
    .single();

  if (error) {
    if (error.code === "42501") throw ApiError.forbidden("You cannot raise a request for this household.");
    if (error.code === "23503") throw ApiError.badRequest("That asset is not part of this household.");
    throw new Error(`createServiceRequest failed: ${error.code ?? "unknown"}`);
  }

  return { id: (data as Row).id as string };
}

export async function listLaundryNeeds(
  supabase: SupabaseClient,
  householdId: string,
): Promise<LaundryNeed[]> {
  const { data, error } = await supabase
    .from("laundry_needs")
    .select("id, label, for_member_id, needed_by, state, state_as_of, drying_hours, requires_outdoor_drying")
    .eq("household_id", householdId)
    .order("needed_by", { ascending: true });

  if (error) throw new Error(`listLaundryNeeds failed: ${error.code ?? "unknown"}`);

  return (data ?? []).map((row) => ({
    id: row.id as string,
    label: row.label as string,
    forMemberId: (row.for_member_id as string | null) ?? null,
    neededBy: new Date(row.needed_by as string),
    state: row.state as LaundryState,
    stateAsOf: row.state_as_of ? new Date(row.state_as_of as string) : null,
    dryingHours: Number(row.drying_hours),
    requiresOutdoorDrying: row.requires_outdoor_drying as boolean,
  }));
}

export async function listPetCareNeeds(
  supabase: SupabaseClient,
  householdId: string,
): Promise<PetCareNeed[]> {
  const { data, error } = await supabase
    .from("pet_care_needs")
    .select(
      "id, kind, interval_days, last_done_on, due_on, responsible_member_id, supply_days_remaining, pets!inner(id, name, species)",
    )
    .eq("household_id", householdId);

  if (error) throw new Error(`listPetCareNeeds failed: ${error.code ?? "unknown"}`);

  return (data ?? []).map((row) => {
    // PostgREST types a to-one embed as an array; normalising here keeps the
    // shape the domain expects rather than leaking the client's quirk outwards.
    const embedded = (row as Row).pets as Row | Row[] | null;
    const pet = (Array.isArray(embedded) ? embedded[0] : embedded) ?? null;

    return {
      id: row.id as string,
      pet: {
        id: (pet?.id as string) ?? "",
        name: (pet?.name as string) ?? "This pet",
        species: (pet?.species as string) ?? "",
      },
      kind: row.kind as PetCareKind,
      intervalDays: (row.interval_days as number | null) ?? null,
      lastDoneOn: (row.last_done_on as string | null) ?? null,
      dueOn: (row.due_on as string | null) ?? null,
      responsibleMemberId: (row.responsible_member_id as string | null) ?? null,
      supplyDaysRemaining: (row.supply_days_remaining as number | null) ?? null,
    };
  });
}

/**
 * Pets as their own manageable entity (CLAUDE.md rule 12) — everything the
 * household has told WonderHome about one, not just what `pet_care_needs`
 * borrows for a care rhythm.
 */
export async function listPets(
  supabase: SupabaseClient,
  householdId: string,
  options?: { includeRetired?: boolean },
): Promise<Pet[]> {
  let query = supabase
    .from("pets")
    .select("id, name, setup_name, species, date_of_birth, gender, vet_name, vet_contact, notes, active, photo_path")
    .eq("household_id", householdId)
    .order("name", { ascending: true });
  if (!options?.includeRetired) query = query.eq("active", true);

  // Each pet's likes come in the same wave (the owner, 2026-10-20); none before the table exists.
  const [{ data, error }, preferences] = await Promise.all([query, listPetPreferences(supabase, householdId)]);
  if (error) throw new Error(`listPets failed: ${error.code ?? "unknown"}`);

  const rows = (data ?? []) as Row[];
  const photoUrls = await signAvatarPaths(
    supabase,
    rows.map((row) => row.photo_path as string | null).filter((path): path is string => Boolean(path)),
  );

  return rows.map((row: Row) => ({
    id: row.id as string,
    name: row.name as string,
    setupName: (row.setup_name as string | null) ?? null,
    species: row.species as string,
    dateOfBirth: (row.date_of_birth as string | null) ?? null,
    gender: (row.gender as string | null) ?? null,
    vetName: (row.vet_name as string | null) ?? null,
    vetContact: (row.vet_contact as string | null) ?? null,
    notes: (row.notes as string | null) ?? null,
    active: row.active as boolean,
    photoUrl: row.photo_path ? (photoUrls.get(row.photo_path as string) ?? null) : null,
    preferences: preferences.filter((entry) => entry.petId === row.id),
  }));
}

export type CreatePetInput = {
  householdId: string;
  name: string;
  species: string;
  dateOfBirth?: string | null;
  gender?: string | null;
  vetName?: string | null;
  vetContact?: string | null;
  notes?: string | null;
};

async function createPetImpl(supabase: SupabaseClient, input: CreatePetInput): Promise<{ id: string }> {
  const { data, error } = await supabase
    .from("pets")
    .insert({
      household_id: input.householdId,
      name: input.name,
      species: input.species,
      date_of_birth: input.dateOfBirth ?? null,
      gender: input.gender ?? null,
      vet_name: input.vetName ?? null,
      vet_contact: input.vetContact ?? null,
      notes: input.notes ?? null,
    })
    .select("id")
    .single();

  if (error) {
    if (error.code === "42501") throw ApiError.forbidden("Only a household administrator can add a pet.");
    throw new Error(`createPet failed: ${error.code ?? "unknown"}`);
  }

  return { id: (data as Row).id as string };
}

export type UpdatePetInput = {
  name?: string;
  species?: string;
  dateOfBirth?: string | null;
  gender?: string | null;
  vetName?: string | null;
  vetContact?: string | null;
  notes?: string | null;
  /** The storage object path just uploaded to the `avatars` bucket, or null to clear the photo. */
  photoPath?: string | null;
};

async function updatePetImpl(
  supabase: SupabaseClient,
  householdId: string,
  petId: string,
  input: UpdatePetInput,
): Promise<void> {
  const patch: Record<string, unknown> = {};
  if (input.name !== undefined) patch.name = input.name;
  if (input.species !== undefined) patch.species = input.species;
  if (input.dateOfBirth !== undefined) patch.date_of_birth = input.dateOfBirth;
  if (input.gender !== undefined) patch.gender = input.gender;
  if (input.vetName !== undefined) patch.vet_name = input.vetName;
  if (input.vetContact !== undefined) patch.vet_contact = input.vetContact;
  if (input.notes !== undefined) patch.notes = input.notes;
  if (input.photoPath !== undefined) patch.photo_path = input.photoPath;
  if (Object.keys(patch).length === 0) return;

  const { error } = await supabase.from("pets").update(patch).eq("id", petId).eq("household_id", householdId);

  if (error) {
    if (error.code === "42501") throw ApiError.forbidden("Only a household administrator can edit a pet's details.");
    throw new Error(`updatePet failed: ${error.code ?? "unknown"}`);
  }
}

/** The other half of adding a pet (rule 12): retiring it, never a hard delete — `pet_care_needs` keeps its history against this row. */
async function setPetActiveImpl(
  supabase: SupabaseClient,
  householdId: string,
  petId: string,
  active: boolean,
): Promise<void> {
  const { error } = await supabase.from("pets").update({ active }).eq("id", petId).eq("household_id", householdId);

  if (error) {
    if (error.code === "42501") throw ApiError.forbidden("Only a household administrator can retire a pet.");
    throw new Error(`setPetActive failed: ${error.code ?? "unknown"}`);
  }
}

/** A reading with the asset it concerns, which the bare domain type has no need for. */
export type AssetSignal = DeviceSignal & { assetId: string | null };

export async function recentSignals(
  supabase: SupabaseClient,
  householdId: string,
  since: Date,
): Promise<AssetSignal[]> {
  const { data, error } = await supabase
    .from("home_device_signals")
    .select("asset_id, device_key, kind, observed_at, value, confidence")
    .eq("household_id", householdId)
    .gte("observed_at", since.toISOString())
    .order("observed_at", { ascending: false })
    .limit(200);

  if (error) throw new Error(`recentSignals failed: ${error.code ?? "unknown"}`);

  return (data ?? []).map((row) => ({
    deviceKey: row.device_key as string,
    kind: row.kind as SignalKind,
    observedAt: new Date(row.observed_at as string),
    value: Number(row.value),
    confidence: Number(row.confidence),
    assetId: (row.asset_id as string | null) ?? null,
  }));
}

export type HomeAgenda = {
  /** The rows assessed, for a screen that lists them too (read once per request). */
  assets: HomeAsset[];
  requests: ServiceRequest[];
  maintenance: HomeAssessment[];
  laundry: HomeAssessment[];
  pets: HomeAssessment[];
  services: HomeAssessment[];
  /**
   * How many subjects were evaluated to produce the lists above.
   *
   * Carried so a screen can say "nine things checked, one needs you" without
   * counting rows it cannot see. The difference between this and the lists is
   * the part WonderHome handled quietly, which is the number the household
   * actually cares about.
   */
  checked: number;
  /**
   * The weather this agenda was planned under (story 17-007), and what it
   * meant for drying. `off`/`unavailable` means ordinary conditions were
   * assumed — the lists above are still right, just less sharp.
   */
  weather: { status: HouseholdWeather["state"]; place: string | null; drying: DryingConditions };
};

/**
 * Everything in this domain that currently needs a person, and nothing else.
 *
 * An empty agenda is the expected result for a household where things are
 * working, and the UI is expected to say so plainly rather than treat it as an
 * error or an empty list to apologise for.
 */
export async function homeAgenda(
  supabase: SupabaseClient,
  householdId: string,
  options: { now?: Date; forecast?: readonly WeatherWindow[]; someoneAvailable?: boolean } = {},
): Promise<HomeAgenda> {
  const now = options.now ?? new Date();
  // A caller that passes a forecast (a test, an evaluation) is planned under
  // exactly that; everyone else gets the household's own weather, when it is
  // switched on, entitled and answering.
  // Read alongside the domain's own rows, not before them: the weather only
  // shapes the plan once everything is in.
  const [weather, assets, requests, laundry, pets, signals] = await Promise.all([
    options.forecast
      ? ({ state: "ready", place: "", windows: [...options.forecast], fetchedAt: now, stale: false } satisfies HouseholdWeather)
      : householdWeather(supabase, householdId, { now }),
    listAssets(supabase, householdId),
    listServiceRequests(supabase, householdId),
    listLaundryNeeds(supabase, householdId),
    listPetCareNeeds(supabase, householdId),
    recentSignals(supabase, householdId, new Date(now.getTime() - 72 * 3_600_000)),
  ]);
  const conditions = dryingConditions(weather.state === "ready" ? weather.windows : []);

  const open = openRequestAssetIds(requests);
  const byAsset = new Map<string, DeviceSignal[]>();
  for (const signal of signals) {
    if (!signal.assetId) continue;
    byAsset.set(signal.assetId, [...(byAsset.get(signal.assetId) ?? []), signal]);
  }

  const today = householdDay(now);
  const checked = assets.length + requests.length + laundry.length + pets.length;

  return {
    checked,
    assets,
    requests,
    maintenance: maintenanceAgenda(assets, {
      now,
      today,
      signalsFor: (assetId) => byAsset.get(assetId) ?? [],
      hasOpenRequest: (assetId) => open.has(assetId),
    }),
    laundry: laundry
      .map((need) =>
        assessLaundry(need, { now, conditions, someoneAvailable: options.someoneAvailable ?? true }),
      )
      .filter((assessment) => assessment.notable),
    pets: petAgenda(pets, today),
    services: requests
      .map((request) => assessServiceRequest(request, now))
      .filter((assessment) => assessment.notable),
    weather: {
      status: weather.state,
      place: weather.state === "off" ? null : weather.place || null,
      drying: conditions,
    },
  };
}

/**
 * "Done" on a pet's care (story 23-005): fed the medication, walked, cleaned
 * the litter. A repeating need counts from today again; a one-off need keeps
 * its date and is simply marked done on it. The reminder resolves on its own.
 */
async function markPetCareDoneImpl(
  supabase: SupabaseClient,
  input: { householdId: string; needId: string; doneOn: string },
): Promise<void> {
  const { data, error } = await supabase
    .from("pet_care_needs")
    .select("id, interval_days")
    .eq("id", input.needId)
    .eq("household_id", input.householdId)
    .maybeSingle();
  if (error) throw new Error(`markPetCareDone failed: ${error.code ?? "unknown"}`);
  if (!data) throw ApiError.notFound("That care is no longer here.");

  const repeats = (data as { interval_days: number | null }).interval_days !== null;
  const { error: updateError } = await supabase
    .from("pet_care_needs")
    .update(repeats ? { last_done_on: input.doneOn, due_on: null } : { last_done_on: input.doneOn })
    .eq("id", input.needId)
    .eq("household_id", input.householdId);
  if (updateError) throw new Error(`markPetCareDone failed: ${updateError.code ?? "unknown"}`);
}

export type PetCareInput = {
  householdId: string;
  petId: string;
  /** The one to change; none adds one. */
  id?: string | null;
  kind: PetCareKind;
  /** Null for something that happens once. */
  intervalDays: number | null;
  nextOn: string;
};

/** Adds something a pet needs, or changes one already there: the source of pet care reminders. */
async function savePetCareNeedImpl(supabase: SupabaseClient, input: PetCareInput): Promise<void> {
  // The date somebody picked is the next one, whatever was done before it.
  const row = { kind: input.kind, interval_days: input.intervalDays, due_on: input.nextOn, last_done_on: null };
  const { data, error } = input.id
    ? await supabase.from("pet_care_needs").update(row).eq("id", input.id).eq("household_id", input.householdId).eq("pet_id", input.petId).select("id")
    : await supabase.from("pet_care_needs").insert({ ...row, household_id: input.householdId, pet_id: input.petId }).select("id");
  if (error) throw new Error(`savePetCareNeed failed: ${error.code ?? "unknown"}`);
  if (!data || data.length === 0) throw ApiError.notFound("That care is no longer here.");
}

async function removePetCareNeedImpl(supabase: SupabaseClient, input: { householdId: string; id: string }): Promise<void> {
  const { error } = await supabase.from("pet_care_needs").delete().eq("id", input.id).eq("household_id", input.householdId);
  if (error) throw new Error(`removePetCareNeed failed: ${error.code ?? "unknown"}`);
}

// Every write forgets the household's cached context once it succeeds, so
// the next HomeTalk answer sees the change (Wave 1 §14).
export type UpdateAssetInput = {
  name?: string;
  category?: AssetCategory;
  location?: string | null;
  serviceIntervalDays?: number | null;
  lastServicedOn?: string | null;
  warrantyExpiresOn?: string | null;
  amcExpiresOn?: string | null;
};

/**
 * Changing what the household said about a thing in the house (rule 12): its
 * name, kind, place, service interval, last service and cover dates. An Admin
 * may change any; the member responsible for it may too (the table's policy).
 */
async function updateAssetImpl(supabase: SupabaseClient, householdId: string, assetId: string, input: UpdateAssetInput): Promise<void> {
  const patch: Row = {};
  if (input.name !== undefined) patch.name = input.name;
  if (input.category !== undefined) patch.category = input.category;
  if (input.location !== undefined) patch.location = input.location;
  if (input.serviceIntervalDays !== undefined) patch.service_interval_days = input.serviceIntervalDays;
  if (input.lastServicedOn !== undefined) patch.last_serviced_on = input.lastServicedOn;
  if (input.warrantyExpiresOn !== undefined) patch.warranty_expires_on = input.warrantyExpiresOn;
  if (input.amcExpiresOn !== undefined) patch.amc_expires_on = input.amcExpiresOn;
  if (Object.keys(patch).length === 0) return;
  const { data, error } = await supabase.from("home_assets").update(patch).eq("household_id", householdId).eq("id", assetId).select("id");
  if (error) throw new Error(`updateAsset failed: ${error.code ?? "unknown"}`);
  if ((data ?? []).length === 0) throw ApiError.forbidden("Only an Admin, or whoever looks after it, can change this.");
}

/**
 * Retiring a thing (sold, replaced, gone) or bringing it back. Never a delete:
 * its service history and the requests raised against it stay readable.
 */
async function setAssetStatusImpl(supabase: SupabaseClient, householdId: string, assetId: string, status: "active" | "retired"): Promise<void> {
  const { data, error } = await supabase.from("home_assets").update({ status }).eq("household_id", householdId).eq("id", assetId).select("id");
  if (error) throw new Error(`setAssetStatus failed: ${error.code ?? "unknown"}`);
  if ((data ?? []).length === 0) throw ApiError.forbidden("Only an Admin, or whoever looks after it, can change this.");
}

/**
 * "Serviced" on a thing: the visit goes into its history (`asset_service_events`)
 * and the next service is counted from that day.
 */
async function recordAssetServiceImpl(
  supabase: SupabaseClient,
  input: { householdId: string; assetId: string; occurredOn: string; kind?: "service" | "repair" | "inspection" | "replacement"; providerName?: string | null },
): Promise<void> {
  const { error } = await supabase.from("asset_service_events").insert({
    household_id: input.householdId,
    asset_id: input.assetId,
    kind: input.kind ?? "service",
    occurred_on: input.occurredOn,
    provider_name: input.providerName ?? null,
  });
  if (error) {
    if (error.code === "42501") throw ApiError.forbidden("You cannot record a service for this household.");
    throw new Error(`recordAssetService failed: ${error.code ?? "unknown"}`);
  }
  await updateAssetImpl(supabase, input.householdId, input.assetId, { lastServicedOn: input.occurredOn });
}

export type AssetServiceEvent = { id: string; assetId: string; kind: string; occurredOn: string; providerName: string | null };

/** The most recent visits to a household's things, newest first, for each thing's history. */
export async function listAssetServiceEvents(supabase: SupabaseClient, householdId: string): Promise<AssetServiceEvent[]> {
  const { data, error } = await supabase
    .from("asset_service_events")
    .select("id, asset_id, kind, occurred_on, provider_name")
    .eq("household_id", householdId)
    .order("occurred_on", { ascending: false })
    .limit(200);
  if (error) throw new Error(`listAssetServiceEvents failed: ${error.code ?? "unknown"}`);
  return ((data ?? []) as Row[]).map((row) => ({
    id: row.id as string,
    assetId: row.asset_id as string,
    kind: row.kind as string,
    occurredOn: row.occurred_on as string,
    providerName: (row.provider_name as string | null) ?? null,
  }));
}

export type UpdateServiceRequestInput = {
  status?: ServiceStatus;
  subject?: string;
  providerName?: string | null;
  providerContact?: string | null;
  scheduledFor?: Date | null;
  nextAction?: string | null;
  nextActionBy?: "household" | "provider" | null;
};

/**
 * Moving a service request on (booked, in progress, waiting for parts, done,
 * cancelled) or correcting what it says. A status change goes through the
 * same `transition` rules the agents use, so a finished request never reopens
 * and a settled one never keeps a next action. Cancelling is how a request is
 * taken back; it stays on record.
 */
async function updateServiceRequestImpl(
  supabase: SupabaseClient,
  householdId: string,
  requestId: string,
  input: UpdateServiceRequestInput,
  now = new Date(),
): Promise<void> {
  const current = (await listServiceRequests(supabase, householdId)).find((request) => request.id === requestId);
  if (!current) throw ApiError.notFound("That request isn't here any more.");
  let next: ServiceRequest = current;
  if (input.status && input.status !== current.status) {
    const moved = transition(current, input.status, {
      at: now,
      scheduledFor: input.scheduledFor,
      nextAction: input.nextAction,
      nextActionBy: input.nextActionBy,
    });
    if (!moved.ok) throw ApiError.badRequest(moved.reason);
    next = moved.request;
  } else if (current.status !== "completed" && current.status !== "cancelled") {
    next = {
      ...current,
      scheduledFor: input.scheduledFor !== undefined ? input.scheduledFor : current.scheduledFor,
      nextAction: input.nextAction !== undefined ? input.nextAction : current.nextAction,
      nextActionBy: input.nextActionBy !== undefined ? input.nextActionBy : current.nextActionBy,
    };
  }
  const { error } = await supabase
    .from("service_requests")
    .update({
      status: next.status,
      subject: input.subject ?? current.subject,
      provider_name: input.providerName !== undefined ? input.providerName : current.providerName,
      provider_contact: input.providerContact !== undefined ? input.providerContact : current.providerContact,
      scheduled_for: next.scheduledFor ? next.scheduledFor.toISOString() : null,
      next_action: next.nextAction,
      next_action_by: next.nextActionBy,
    })
    .eq("household_id", householdId)
    .eq("id", requestId);
  if (error) {
    if (error.code === "42501") throw ApiError.forbidden("You cannot change requests for this household.");
    throw new Error(`updateServiceRequest failed: ${error.code ?? "unknown"}`);
  }
}

export const createAsset = invalidatesContext(createAssetImpl, (_supabase, input) => input.householdId);
export const createServiceRequest = invalidatesContext(createServiceRequestImpl, (_supabase, input) => input.householdId);
export const createPet = invalidatesContext(createPetImpl, (_supabase, input) => input.householdId);
export const updatePet = invalidatesContext(updatePetImpl, (_supabase, householdId) => householdId);
export const setPetActive = invalidatesContext(setPetActiveImpl, (_supabase, householdId) => householdId);
export const markPetCareDone = invalidatesContext(markPetCareDoneImpl, (_supabase, input) => input.householdId);
export const savePetCareNeed = invalidatesContext(savePetCareNeedImpl, (_supabase, input) => input.householdId);
export const removePetCareNeed = invalidatesContext(removePetCareNeedImpl, (_supabase, input) => input.householdId);
export const updateAsset = invalidatesContext(updateAssetImpl, (_supabase, householdId) => householdId);
export const setAssetStatus = invalidatesContext(setAssetStatusImpl, (_supabase, householdId) => householdId);
export const recordAssetService = invalidatesContext(recordAssetServiceImpl, (_supabase, input) => input.householdId);
export const updateServiceRequest = invalidatesContext(updateServiceRequestImpl, (_supabase, householdId) => householdId);
