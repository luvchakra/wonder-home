import type { AuditEventType } from "../api/audit";

/** How the daily tidy's reasons read in the activity log (`homebrain/intake/tidy.ts`). */
const TIDY_REASON_WORDS: Record<string, string> = {
  past_date: "Its day has passed",
  already_recorded: "Already on record",
  superseded: "Replaced by a newer one",
  cancelled: "Called off",
  unreadable: "Still unreadable after every try",
  not_household: "Not household information (a web page, an ad or a newsletter)",
  kept_as_note: "Kept as a household note",
  not_resent: "Couldn't be read and wasn't sent again",
  health_not_claimed: "A health document nobody said was theirs",
  suspected_scam: "Looked like a scam (asked for a PIN or OTP, or to pay through a link), so nothing was recorded",
  removed_by_person: "Set aside by a person",
};

/**
 * Which household actions leave a trail, and where each one is recorded
 * (story 15-006).
 *
 * The catalogue exists because of a specific failure mode. `AUDIT_EVENTS`
 * names the events the trail can hold, but naming an event is not recording
 * it, and an administrator reading a trail that quietly omits half of what
 * happened concludes that nothing happened. That is worse than no trail: a
 * gap in a record people trust reads as evidence of absence.
 *
 * So every sensitive action is declared here with the file that records it,
 * and `sensitive-actions.test.ts` opens that file and checks the event is
 * actually written. A declared action nobody emits fails the build. Adding an
 * action to the audit enum without wiring it up is no longer possible to do
 * quietly, which is the whole point.
 *
 * What counts as sensitive: anything that changes who may see or do what,
 * anything that moves money, anything that reaches outside the household, and
 * anything a person would want to be able to ask about afterwards.
 */

export type SensitiveAction = {
  event: AuditEventType;
  /** Why this one is sensitive. The reasoning, not a restatement. */
  because: string;
  /**
   * The file that writes it, relative to the repository root. Checked by the
   * coverage test — a path that no longer records this event fails.
   */
  recordedIn: string;
};

export const SENSITIVE_ACTIONS: readonly SensitiveAction[] = [
  {
    event: "household.reset",
    because: "Every member but the owner and every record of the home went at once; this entry is what survives it.",
    recordedIn: "supabase/migrations/20261121010000_household_reset.sql",
  },
  {
    event: "household.reset.files",
    because: "Uploaded files are removed after the reset commits; any that could not be are listed here, not forgotten.",
    recordedIn: "packages/core/src/household/reset-repository.ts",
  },
  {
    event: "household.exported",
    because: "A copy of everything the home holds left WonderHome.",
    recordedIn: "apps/web/app/api/v1/households/[householdId]/export/full/route.ts",
  },
  {
    event: "household.ownership_transferred",
    because: "The one person who can reset the home, and who can never be removed from it, changed.",
    recordedIn: "supabase/migrations/20261224153017_member_deletion_and_ownership.sql",
  },
  {
    event: "household.created",
    because: "The beginning of everything else in the trail.",
    recordedIn: "supabase/migrations/20260917005443_identity_rls_and_creation.sql",
  },
  {
    event: "member.added",
    because: "One more person can now see the household.",
    recordedIn: "packages/core/src/identity/invitations.ts",
  },
  {
    event: "member.role_granted",
    because: "Changes what somebody may do, including to other people.",
    recordedIn: "packages/core/src/identity/households.ts",
  },
  {
    event: "member.role_revoked",
    because: "Takes away access. The person it happened to will want to know when.",
    recordedIn: "packages/core/src/identity/households.ts",
  },
  {
    event: "member.profile_updated",
    because: "Someone's own details — name, birthdate, relationship — changed on their behalf.",
    recordedIn: "packages/core/src/identity/households.ts",
  },
  {
    event: "member.locale_updated",
    because: "How WonderHome speaks to someone changed, possibly set for them by an Admin.",
    recordedIn: "packages/core/src/i18n/repository.ts",
  },
  {
    event: "member.email_set",
    because: "Whoever signs in with this email becomes this member — it decides who can enter the household as them.",
    recordedIn: "packages/core/src/identity/member-email.ts",
  },
  {
    event: "member.email_cleared",
    because: "Nobody can now sign in as this member by email.",
    recordedIn: "packages/core/src/identity/member-email.ts",
  },
  {
    event: "member.signed_in_by_email",
    because: "Somebody entered the household as a member the family recorded, matched by their verified email.",
    recordedIn: "supabase/migrations/20261018160000_member_sign_in_by_email.sql",
  },
  {
    event: "member.phone_set",
    because: "Whoever signs in with this phone number becomes this member — it decides who can enter the household as them.",
    recordedIn: "packages/core/src/identity/member-phone.ts",
  },
  {
    event: "member.phone_cleared",
    because: "Nobody can now sign in as this member by phone.",
    recordedIn: "packages/core/src/identity/member-phone.ts",
  },
  {
    event: "member.signed_in_by_phone",
    because: "Somebody entered the household as a member the family recorded, matched by their verified phone number.",
    recordedIn: "supabase/migrations/20261018210000_member_phone_numbers.sql",
  },
  {
    event: "household.locale_updated",
    because: "The household's region, currency, time zone or default language changed for everyone.",
    recordedIn: "packages/core/src/i18n/repository.ts",
  },
  {
    event: "invitation.created",
    because: "An outstanding invitation is a way into the household.",
    recordedIn: "packages/core/src/identity/invitations.ts",
  },
  {
    event: "invitation.revoked",
    because: "Closing that way in is as worth recording as opening it.",
    recordedIn: "packages/core/src/identity/invitations.ts",
  },
  {
    event: "invitation.accepted",
    because: "The moment a token became a member.",
    recordedIn: "supabase/migrations/20260917010739_household_invitations.sql",
  },
  {
    event: "child.created",
    because: "A child's record is the most protected thing the household holds.",
    recordedIn: "supabase/migrations/20260917011744_child_profiles_and_guardians.sql",
  },
  {
    event: "playbook.updated",
    because: "Changes what WonderHome plans for and when it speaks up.",
    recordedIn: "packages/core/src/household/configuration-repository.ts",
  },
  {
    event: "responsibility.updated",
    because: "Changes who is accountable and how far WonderHome may act alone.",
    recordedIn: "packages/core/src/household/configuration-repository.ts",
  },
  {
    event: "policy.updated",
    because: "The household's own rules, including what may be sent to a model provider.",
    recordedIn: "packages/core/src/household/configuration-repository.ts",
  },
  {
    event: "integration.connected",
    because: "Household data now flows to or from somewhere outside it.",
    recordedIn: "packages/core/src/integrations/repository.ts",
  },
  {
    event: "integration.disconnected",
    because: "Household data stops flowing to or from a provider — a decision someone made about the household.",
    recordedIn: "packages/core/src/integrations/repository.ts",
  },
  {
    event: "school.portal_connected",
    because: "A parent's sign-in to a child's school portal is now stored, and the account stays linked until someone takes it down.",
    recordedIn: "packages/core/src/school/portal-credentials.ts",
  },
  {
    event: "school.portal_disconnected",
    because: "The household's stored sign-in to a school portal was removed — as worth recording as storing it.",
    recordedIn: "packages/core/src/school/portal-credentials.ts",
  },
  {
    event: "ai.key_set",
    because: "Changes which company's servers answer for this household.",
    recordedIn: "packages/core/src/ai/credentials.ts",
  },
  {
    event: "ai.key_removed",
    because: "Sends the household back to the platform key, under different terms.",
    recordedIn: "packages/core/src/ai/credentials.ts",
  },
  {
    event: "ai.voice_key_set",
    because: "Lets Gemini voice run on the family's own Google key, whichever company answers everything else.",
    recordedIn: "packages/core/src/ai/credentials.ts",
  },
  {
    event: "ai.voice_key_removed",
    because: "Gemini voice goes back to the assistant's own key, or stops where that key is not Google's.",
    recordedIn: "packages/core/src/ai/credentials.ts",
  },
  {
    event: "voice.key_set",
    because: "Moves who hears this household from WonderHome's speech service to the family's own Google account.",
    recordedIn: "packages/core/src/voice/repository.ts",
  },
  {
    event: "voice.key_removed",
    because: "Moves it back again, under different terms with the provider.",
    recordedIn: "packages/core/src/voice/repository.ts",
  },
  {
    event: "voice.settings_changed",
    because: "Decides whether what is said out loud leaves the browser at all, and in which language.",
    recordedIn: "packages/core/src/voice/repository.ts",
  },
  {
    event: "voice.live_engine_changed",
    because: "Chooses who answers a live conversation for this member — WonderHome's own voice or Gemini Live, which sends what is said to Google.",
    recordedIn: "packages/core/src/voice/repository.ts",
  },
  {
    event: "privacy.export_requested",
    because: "A copy of household data left the household. Somebody will ask when, and who asked for it.",
    recordedIn: "packages/core/src/privacy/repository.ts",
  },
  {
    event: "privacy.deletion_requested",
    because: "Starts a clock that ends with data gone. The grace window only helps if the household can see it running.",
    recordedIn: "packages/core/src/privacy/repository.ts",
  },
  {
    event: "privacy.deletion_cancelled",
    because: "Stopping the clock matters as much as starting it, and proves the window was real.",
    recordedIn: "packages/core/src/privacy/repository.ts",
  },
  {
    event: "privacy.deletion_fulfilled",
    because: "The moment the grace window ends and a member's data is actually deleted — the thing the earlier clock was counting down to.",
    recordedIn: "supabase/migrations/20261224153017_member_deletion_and_ownership.sql",
  },
  {
    event: "privacy.request_refused",
    because: "Staff said no to a household's own export or deletion request. The household is owed a reason and a record of when.",
    recordedIn: "packages/core/src/platform/privacy-requests.ts",
  },
  {
    event: "subscription.changed",
    because: "Changes what the household may do. Somebody will ask when a capability stopped, and why.",
    recordedIn: "packages/core/src/billing/repository.ts",
  },
  {
    event: "developer_key.created",
    because: "An app outside WonderHome was given a way in. The household can see who made the key and what it may do.",
    recordedIn: "packages/core/src/developer/keys.ts",
  },
  {
    event: "developer_key.revoked",
    because: "A way in was closed. Somebody will ask when an app stopped working, and who stopped it.",
    recordedIn: "packages/core/src/developer/keys.ts",
  },
  {
    event: "payment.refund_requested",
    because: "Platform staff sent money back to the household. The family can see who asked, why and how much.",
    recordedIn: "packages/core/src/platform/payments.ts",
  },
  {
    event: "support.access_granted",
    because: "Somebody outside the family was allowed in. The family can read this row.",
    recordedIn: "packages/core/src/platform/admin.ts",
  },
  {
    event: "platform.plan_updated",
    because: "The platform owner changed what a plan is called, costs or includes. It belongs to no household, so no family reads this row; the platform audit log does.",
    recordedIn: "packages/core/src/billing/plan-edit.ts",
  },
  {
    event: "platform.price_linked",
    because: "The platform owner created or linked the payment provider's plan for one of our prices. It belongs to no household; the platform audit log reads it.",
    recordedIn: "packages/core/src/billing/provider-plans.ts",
  },
  {
    event: "platform.whatsapp_tested",
    because: "Platform staff ran \"Test WhatsApp\": calls to Meta with the saved token and a signed delivery to the live webhook. It belongs to no household; the platform audit log reads it, with each check's result and never a secret.",
    recordedIn: "apps/web/app/platform-admin/whatsapp-test-actions.ts",
  },
  {
    event: "platform.email_tested",
    because: "Platform staff sent a test email from Platform admin. It belongs to no household; the platform audit log reads it, with which test and whether it went, never the address.",
    recordedIn: "apps/web/app/platform-admin/email-test-actions.ts",
  },
  {
    event: "platform.saved_secrets_sealed",
    because: "The platform owner encrypted the website passwords saved before the app did it itself. It names no household; the platform audit log reads it, with how many and never a value.",
    recordedIn: "apps/web/app/platform-admin/seal-secrets-action.ts",
  },
  {
    event: "platform_admin.granted",
    because: "Someone was made platform staff from WONDERHOME_PLATFORM_ADMINS. It belongs to no household; the platform audit log reads it, with the email only as a fingerprint.",
    recordedIn: "packages/core/src/platform/admins-variable.ts",
  },
  {
    event: "platform_admin.role_changed",
    because: "A staff member's role changed, or a suspended one came back, because WONDERHOME_PLATFORM_ADMINS changed. The platform audit log reads it.",
    recordedIn: "packages/core/src/platform/admins-variable.ts",
  },
  {
    event: "platform_admin.suspended",
    because: "A staff member's email left WONDERHOME_PLATFORM_ADMINS, so their access ended. The platform audit log reads it.",
    recordedIn: "packages/core/src/platform/admins-variable.ts",
  },
  {
    event: "feature_flag.changed",
    because: "Staff turned an experimental capability on or off for this household. The family can read this row.",
    recordedIn: "packages/core/src/platform/feature-flags.ts",
  },
  {
    event: "homesend.intake_received",
    because: "External content — a photo, file or pasted forward — entered the household from outside HomeTalk.",
    recordedIn: "packages/core/src/homesend/repository.ts",
  },
  {
    event: "homesend.security_rejected",
    because: "An upload's bytes did not match what it claimed to be. The household should be able to ask what was sent and why it was refused.",
    recordedIn: "packages/core/src/homesend/repository.ts",
  },
  {
    event: "homesend.applied",
    because: "A bill, school item or grocery item was written from outside content, not typed in by hand.",
    recordedIn: "packages/core/src/homesend/changes.ts",
  },
  {
    event: "homesend.auto_added",
    because: "HomeSend added an entry on its own, without a person's review (the owner, 2026-11-03). The household should see how sure it was, from where, and whether it is still being checked.",
    recordedIn: "packages/core/src/homesend/changes.ts",
  },
  {
    event: "homesend.confirmed",
    because: "An entry HomeSend added while still checking became confirmed — by a person, or by answers that raised it over the household's bar — so its reminders start.",
    recordedIn: "packages/core/src/homesend/changes.ts",
  },
  {
    event: "homesend.dismissed",
    because: "A household decided something sent in was not worth acting on — as worth recording as acting on it.",
    recordedIn: "packages/core/src/homesend/repository.ts",
  },
  {
    event: "homesend.undone",
    because: "A HomeSend write was reversed. The reversal is a change to household data, same as the write it undoes.",
    recordedIn: "packages/core/src/homesend/changes.ts",
  },
  {
    event: "homesend.archived",
    because: "Something sent in waited 30 days untouched and was set aside. It is kept and can be restored, so the household should see when it moved.",
    recordedIn: "supabase/migrations/20261103120002_homesend_lifecycle.sql",
  },
  {
    event: "homesend.auto_archived",
    because: "The daily tidy set aside something sent in that no longer applies (its day passed, it is already on record, a newer one replaced it, or it could not be read). It is kept and can be restored, so the household should see when and why it moved, and whether a rule or a checked AI verdict decided.",
    recordedIn: "packages/core/src/homesend/tidy-run.ts",
  },
  {
    event: "homesend.kept_checking",
    because: "A money or health entry HomeSend added stays Checking after its question closed unanswered (2026-11-14, decision 4): its reminders say \"check before paying\", and the household should see that nobody confirmed it.",
    recordedIn: "packages/core/src/homesend/needs-you.ts",
  },
  {
    event: "homesend.matched_update",
    because: "A bill sent in matched one already on record, and \"Update the existing bill?\" changed that bill: the new amount or date by a person's Update or by the 24-hour default (marked Checking, owner 2026-11-20), a person's Cancel it, or kept as it is marked Checking when a message said it was called off. It changes a money record, so the household should see who or what did it.",
    recordedIn: "packages/core/src/homesend/matched-update.ts",
  },
  {
    event: "homesend.payment_recorded",
    because: "A bank, card or UPI message forwarded to HomeSend said the household paid (2026-11-20 review, decision 2): the bill it paid was marked paid, as Checking with Undo, or the payment was recorded on its own. WonderHome never pays; it changes a money record, so the household should see what did it.",
    recordedIn: "packages/core/src/homesend/payment-apply.ts",
  },
  {
    event: "homesend.added_checking",
    because: "Something sent in that waited (a bill, receipt or health document record first couldn't add on its own) was added with what is known, marked Checking, by a person's Add on \"Add this bill?\" or by its 24-hour default (owner 2026-11-20: \"record\"). It writes a money or health record, so the household should see who or what did it.",
    recordedIn: "packages/core/src/homesend/add-default.ts",
  },
  {
    event: "homesend.health_filed_for",
    because: "A health document from someone an Admin put on \"Who may file health records for others\" named another household member, and was filed for that member, marked Checking, with no question (owner 2026-11-20). It writes one person's health record from another person's upload, so the household should see who did it.",
    recordedIn: "packages/core/src/homesend/add-default.ts",
  },
  {
    event: "needs_you.answered",
    because: "Someone answered a \"Needs you\" question with one tap, which changed an entry or set an item aside. It is a change to household data made in their name.",
    recordedIn: "apps/web/app/(auth)/needs-you-actions.ts",
  },
  {
    event: "needs_you.defaulted",
    because: "Nobody answered a \"Needs you\" question within 24 hours, so its stated default applied by itself (2026-11-14, decision 4). The household should see what WonderHome did without a person, and can undo it.",
    recordedIn: "packages/core/src/hometalk/needs-you-run.ts",
  },
  {
    event: "homesend.restored",
    because: "An archived HomeSend item was put back to wait for a person.",
    recordedIn: "packages/core/src/homesend/repository.ts",
  },
  {
    event: "homesend.archived_all",
    because: "An Admin set aside everything waiting or unreadable in HomeSend with one tap. Nothing was added or deleted and each can be restored, so the household should see when and how many moved.",
    recordedIn: "apps/web/app/(auth)/home-send-clear-actions.ts",
  },
  {
    event: "homesend.restored_all",
    because: "An Admin undid \"Archive all\", putting those items back to wait for a person.",
    recordedIn: "apps/web/app/(auth)/home-send-clear-actions.ts",
  },
  {
    event: "homesend.removed",
    because: "A person removed a HomeSend item on its own (archived with a reason, and the entry it had added undone). It is kept and can be restored.",
    recordedIn: "apps/web/app/(auth)/home-send-remove-actions.ts",
  },
  {
    event: "finance.bill_removed",
    because: "A person took a bill off the list (stood down, never deleted; its payments stay). Money records are what a family asks about afterwards.",
    recordedIn: "packages/core/src/finance/remove-bills.ts",
  },
  {
    event: "finance.bill_added",
    because: "An Admin added a bill by hand. A bill's full record (11-021) shows who added it and when.",
    recordedIn: "apps/web/app/(auth)/finance-actions.ts",
  },
  {
    event: "finance.bill_changed",
    because: "An Admin edited a bill's name, amount, due date, payee or who handles it; the bill's record lists each change and by whom (11-021).",
    recordedIn: "apps/web/app/(auth)/finance-actions.ts",
  },
  {
    event: "finance.autopay_recorded",
    because: "The daily pass recorded an autopay bill as paid on its due date (11-024), Checking with Undo. WonderHome never pays; a family asks afterwards who marked it.",
    recordedIn: "packages/core/src/finance/autopay.ts",
  },
  {
    event: "finance.autopay_undone",
    because: "Someone undid a payment the autopay pass recorded (11-024); the bill went back as it was.",
    recordedIn: "packages/core/src/finance/autopay.ts",
  },
  {
    event: "finance.bill_marked_paid",
    because: "Someone recorded a payment made elsewhere (in full or in part). Money settled without WonderHome paying is what a family asks about afterwards.",
    recordedIn: "apps/web/app/(auth)/finance-actions.ts",
  },
  {
    event: "finance.bill_marked_unpaid",
    because: "A settled bill was put back to waiting and its payment taken out of the totals.",
    recordedIn: "apps/web/app/(auth)/finance-actions.ts",
  },
  {
    event: "finance.bill_file_added",
    because: "A photo or PDF of a bill or receipt was attached to the bill's record (11-021).",
    recordedIn: "packages/core/src/finance/bill-attachments.ts",
  },
  {
    event: "finance.bill_file_removed",
    because: "A file attached to a bill was taken off its record; it is kept, not deleted.",
    recordedIn: "packages/core/src/finance/bill-attachments.ts",
  },
  {
    event: "homesend.deleted",
    because: "An archived HomeSend item and its stored file were deleted for good. Only the id is kept; what it held is gone and cannot be restored.",
    recordedIn: "apps/web/app/(auth)/home-send-remove-actions.ts",
  },
  {
    event: "homesend.added_all_anyway",
    because: "An Admin added every waiting HomeSend item at once, below the household's bar. It records how many were added and how many kept waiting behind a guard no button passes.",
    recordedIn: "apps/web/app/(auth)/home-send-clear-actions.ts",
  },
  {
    event: "homesend.added_anyway",
    because: "One entry was added by an Admin's \"Add all anyway\" without its usual checks. It is marked Checking, with how sure HomeSend was, and has its own Undo.",
    recordedIn: "apps/web/app/(auth)/home-send-clear-actions.ts",
  },
  {
    event: "homesend.learned_forgotten",
    because: "An Admin made HomeSend forget which child a sender's notices are for, so it asks again. It records how many were forgotten.",
    recordedIn: "apps/web/app/(auth)/consent-actions.ts",
  },
  {
    event: "homesend.retry_requested",
    because: "A person asked WonderHome to read a failed item again, which reads outside content once more.",
    recordedIn: "packages/core/src/homesend/repository.ts",
  },
  {
    event: "homesend.address_created",
    because: "A standing address that can write into this household exists from this moment on.",
    recordedIn: "packages/core/src/homesend/addresses.ts",
  },
  {
    event: "homesend.address_rotated",
    because: "The old address stops working and a new one starts — worth knowing when, the same as any other credential change.",
    recordedIn: "packages/core/src/homesend/addresses.ts",
  },
  {
    event: "homesend.address_revoked",
    because: "Closing the household's own way in by email is as worth recording as opening it.",
    recordedIn: "packages/core/src/homesend/addresses.ts",
  },
  {
    event: "homesend.allowlist_added",
    because: "Approving a new email sender widens what WonderHome will read and file — a change to the household's privacy gate, worth recording.",
    recordedIn: "packages/core/src/homesend/email-allowlist.ts",
  },
  {
    event: "homesend.sender_held",
    because: "Mail from a sender nobody approved is kept set aside, unread, until the household answers “Trust this sender?” (decision 5, 2026-11-14).",
    recordedIn: "packages/core/src/homesend/sender-trust.ts",
  },
  {
    event: "homesend.sender_trusted",
    because: "Answering “Trust” about a new email sender adds it to the approved senders, widening what WonderHome reads (decision 5, 2026-11-14).",
    recordedIn: "packages/core/src/homesend/sender-trust.ts",
  },
  {
    event: "homesend.sender_pre_trusted",
    because: "A sender the household's own records know (a contact, a child's school, a payee on record) is added to the approved senders without asking, widening what WonderHome reads (decision 4, 2026-11-20).",
    recordedIn: "packages/core/src/homesend/sender-pretrust.ts",
  },
  {
    event: "homesend.sender_blocked",
    because: "Answering “Not ours” about a sender sets its mail aside and drops what it sends later.",
    recordedIn: "packages/core/src/homesend/sender-trust.ts",
  },
  {
    event: "homesend.allowlist_removed",
    because: "Removing an approved sender narrows what WonderHome will read — as worth recording as approving one.",
    recordedIn: "packages/core/src/homesend/email-allowlist.ts",
  },
  {
    event: "webhook.subscription_created",
    because: "A signing secret that can authenticate outbound household events to an external system now exists.",
    recordedIn: "packages/core/src/webhooks/repository.ts",
  },
  {
    event: "webhook.secret_rotated",
    because: "The old secret stops working and a new one starts — worth knowing when, the same as any other credential change.",
    recordedIn: "packages/core/src/webhooks/repository.ts",
  },
  {
    event: "hometalk.executed",
    because: "Something said or typed to WonderHome changed the household — recorded with the channel it came through, so a voice assistant's change is told apart from the app's.",
    recordedIn: "packages/core/src/conversation/repository.ts",
  },
  {
    event: "voice_link.created",
    because: "A voice assistant can now speak for a member of this household, within the scopes they chose.",
    recordedIn: "apps/web/app/(auth)/voice-link-actions.ts",
  },
  {
    event: "voice_link.revoked",
    because: "A voice assistant stopped speaking for a member — every token it held stopped at once.",
    recordedIn: "apps/web/app/(auth)/voice-link-actions.ts",
  },
  {
    event: "whatsapp.connect_requested",
    because: "Someone asked for a one-time code that links a WhatsApp number to them in this household.",
    recordedIn: "apps/web/app/(auth)/whatsapp-actions.ts",
  },
  {
    event: "whatsapp.linked",
    because: "A WhatsApp number can now send things into this household's HomeSend as coming from a member.",
    recordedIn: "packages/core/src/whatsapp/intake.ts",
  },
  {
    event: "whatsapp.disconnected",
    because: "A WhatsApp number stopped reaching this household — nothing it sends is taken in any more.",
    recordedIn: "apps/web/app/(auth)/whatsapp-actions.ts",
  },
  {
    event: "webhook.subscription_disabled",
    because: "Stops an external system receiving this household's events. As worth recording as turning it on.",
    recordedIn: "packages/core/src/webhooks/repository.ts",
  },
  {
    event: "webhook.subscription_enabled",
    because: "Resumes sending this household's events to an external system.",
    recordedIn: "packages/core/src/webhooks/repository.ts",
  },
  {
    event: "health.profile_updated",
    because: "Changes who can see a member's health data or whether AI may help manage it — the privacy scope every later health entity is gated by.",
    recordedIn: "packages/core/src/health/repository.ts",
  },
  {
    event: "health.consent_granted",
    because: "Widens who can see a subject's selected_family health data — a deliberate exception to their own default privacy scope.",
    recordedIn: "packages/core/src/health/repository.ts",
  },
  {
    event: "health.consent_revoked",
    because: "Narrows health-data visibility back down — as worth recording as the grant it undoes.",
    recordedIn: "packages/core/src/health/repository.ts",
  },
  {
    event: "health.appointment_created",
    because: "A new health commitment for a member — who, when, and (when disclosed) why.",
    recordedIn: "packages/core/src/health/appointments.ts",
  },
  {
    event: "health.appointment_updated",
    because: "Changes an appointment's own details — provider, notes, reminder preferences.",
    recordedIn: "packages/core/src/health/appointments.ts",
  },
  {
    event: "health.appointment_status_changed",
    because: "Confirming, completing, cancelling or rescheduling an appointment — each one changes what the household believes is still coming up.",
    recordedIn: "packages/core/src/health/appointments.ts",
  },
  {
    event: "health.issue_created",
    because: "A new health observation about a member — who, and (when disclosed) what.",
    recordedIn: "packages/core/src/health/issues.ts",
  },
  {
    event: "health.issue_updated",
    because: "Changes an observation's own content — label, description, notes.",
    recordedIn: "packages/core/src/health/issues.ts",
  },
  {
    event: "health.issue_status_changed",
    because: "Moving an issue through its lifecycle — mentioned, active, monitoring, resolved, closed — is how the household tracks what is still being watched.",
    recordedIn: "packages/core/src/health/issues.ts",
  },
  {
    event: "health.checkup_created",
    because: "A new recurring preventive-care commitment for a member — who, what, and how often.",
    recordedIn: "packages/core/src/health/checkups.ts",
  },
  {
    event: "health.checkup_updated",
    because: "Changes a checkup's own content — label, type, cadence, notes.",
    recordedIn: "packages/core/src/health/checkups.ts",
  },
  {
    event: "health.checkup_rescheduled",
    because: "Moves when a checkup is next due — worth recording as the schedule change it is.",
    recordedIn: "packages/core/src/health/checkups.ts",
  },
  {
    event: "health.checkup_completed",
    because: "Marks a checkup done and, when a cadence is configured, advances it to its next occurrence.",
    recordedIn: "packages/core/src/health/checkups.ts",
  },
  {
    event: "health.checkup_dismissed",
    because: "Removes a checkup the household no longer wants tracked — reversible, but still a change worth recording.",
    recordedIn: "packages/core/src/health/checkups.ts",
  },
  {
    event: "health.checkup_reactivated",
    because: "Brings back a checkup that had been removed.",
    recordedIn: "packages/core/src/health/checkups.ts",
  },
  {
    event: "health.record_created",
    because: "A health document filed against a member — by hand or confirmed from HomeSend.",
    recordedIn: "packages/core/src/health/records.ts",
  },
  {
    event: "health.record_updated",
    because: "Changes a record's own content — label, type, document date, notes.",
    recordedIn: "packages/core/src/health/records.ts",
  },
  {
    event: "health.record_archived",
    because: "Removes a record the household no longer wants filed — reversible, but still a change worth recording.",
    recordedIn: "packages/core/src/health/records.ts",
  },
  {
    event: "health.record_reactivated",
    because: "Brings back a record that had been archived.",
    recordedIn: "packages/core/src/health/records.ts",
  },
  {
    event: "health.vital_recorded",
    because: "A new structured reading for a member — who, what was measured, and by hand or through HomeTalk.",
    recordedIn: "packages/core/src/health/vitals.ts",
  },
  {
    event: "health.vital_updated",
    because: "Corrects a reading's own content — value, unit, notes.",
    recordedIn: "packages/core/src/health/vitals.ts",
  },
  {
    event: "health.vital_archived",
    because: "Removes a mis-entered reading — reversible, but still a change worth recording.",
    recordedIn: "packages/core/src/health/vitals.ts",
  },
  {
    event: "health.vital_reactivated",
    because: "Brings back a reading that had been archived.",
    recordedIn: "packages/core/src/health/vitals.ts",
  },
  {
    event: "health.routine_created",
    because: "A new recurring measurement commitment for a member — who, what, and how often.",
    recordedIn: "packages/core/src/health/measurement-routines.ts",
  },
  {
    event: "health.routine_updated",
    because: "Changes a routine's own cadence, reminder policy or content.",
    recordedIn: "packages/core/src/health/measurement-routines.ts",
  },
  {
    event: "health.routine_completed",
    because: "Marks a routine done and records the real reading it represents, advancing it to its next occurrence.",
    recordedIn: "packages/core/src/health/measurement-routines.ts",
  },
  {
    event: "health.routine_dismissed",
    because: "Removes a routine the household no longer wants tracked — reversible, but still a change worth recording.",
    recordedIn: "packages/core/src/health/measurement-routines.ts",
  },
  {
    event: "health.routine_reactivated",
    because: "Brings back a routine that had been removed.",
    recordedIn: "packages/core/src/health/measurement-routines.ts",
  },
  {
    event: "health.fitness_goal_created",
    because: "A new consistency-oriented fitness intention for a member — who, what activity, and how often.",
    recordedIn: "packages/core/src/health/fitness.ts",
  },
  {
    event: "health.fitness_goal_updated",
    because: "Changes a goal's own target, frequency or preferred time.",
    recordedIn: "packages/core/src/health/fitness.ts",
  },
  {
    event: "health.fitness_goal_dismissed",
    because: "Removes a goal the household no longer wants tracked — reversible, but still a change worth recording.",
    recordedIn: "packages/core/src/health/fitness.ts",
  },
  {
    event: "health.fitness_goal_reactivated",
    because: "Brings back a goal that had been removed.",
    recordedIn: "packages/core/src/health/fitness.ts",
  },
  {
    event: "health.fitness_session_logged",
    because: "A new logged activity for a member — who, what, and by hand or through HomeTalk.",
    recordedIn: "packages/core/src/health/fitness.ts",
  },
  {
    event: "health.fitness_session_updated",
    because: "Corrects a session's own content — duration, distance, notes.",
    recordedIn: "packages/core/src/health/fitness.ts",
  },
  {
    event: "health.fitness_session_archived",
    because: "Removes a mis-logged session — reversible, but still a change worth recording.",
    recordedIn: "packages/core/src/health/fitness.ts",
  },
  {
    event: "health.fitness_session_reactivated",
    because: "Brings back a session that had been archived.",
    recordedIn: "packages/core/src/health/fitness.ts",
  },
];

/**
 * Events the enum names for work that is not built yet.
 *
 * Declared here rather than deleted from the enum, because the export and
 * deletion flows (story 15-007) will need them and removing them would mean
 * a migration to add them back. The coverage test asserts this list shrinks
 * to nothing as those stories land, so a permanent exemption is not possible
 * to create by accident.
 */
export const NOT_YET_BUILT: readonly { event: AuditEventType; story: string }[] = [
  { event: "member.removed", story: "removing a member is not built" },
  { event: "child.updated", story: "editing a child's record is not built" },
  {
    event: "household.updated",
    story: "no household-level setting (name, timezone, currency…) is editable yet — the Key Member designation that used to emit this was removed",
  },
];

/**
 * What the household reads in their activity trail.
 *
 * Plain sentences about people, not table names. The trail is for the family
 * whose household it describes, and "responsibility.updated on row 4f2b" is a
 * log line, not an answer to "what changed while I was away".
 */
export function describeAuditEvent(
  event: string,
  metadata: Record<string, unknown> = {},
): { title: string; detail: string | null } {
  switch (event) {
    case "household.created":
      return { title: "Household created", detail: null };
    case "household.updated":
      return { title: "Household settings changed", detail: null };
    case "household.reset":
      return { title: "The home was reset by its owner", detail: typeof metadata.members_removed === "number" ? `${metadata.members_removed} members removed` : null };
    case "household.reset.files":
      return { title: "Files from before the reset were removed", detail: typeof metadata.files_left === "number" && metadata.files_left > 0 ? `${metadata.files_left} could not be removed` : null };
    case "household.exported":
      return { title: "The owner downloaded all of the home's data", detail: null };
    case "household.ownership_transferred":
      return { title: "The home was handed over to a new owner", detail: null };
    case "member.added":
      return { title: "Somebody joined the household", detail: stringOr(metadata.role, null) };
    case "member.removed":
      return { title: "Somebody was removed from the household", detail: null };
    case "member.role_granted":
      return { title: "A role was granted", detail: stringOr(metadata.role, null) };
    case "member.role_revoked":
      return { title: "A role was taken away", detail: stringOr(metadata.role, null) };
    case "member.profile_updated":
      return { title: "A member's details were updated", detail: null };
    case "member.locale_updated":
      return { title: "Someone's language or formats were changed", detail: null };
    case "member.email_set":
      return { title: "A member's sign-in email was set", detail: null };
    case "member.email_cleared":
      return { title: "A member's sign-in email was removed", detail: null };
    case "member.signed_in_by_email":
      return { title: "A member signed in for the first time", detail: null };
    case "member.phone_set":
      return { title: "A member's phone number was set", detail: null };
    case "member.phone_cleared":
      return { title: "A member's phone number was removed", detail: null };
    case "member.signed_in_by_phone":
      return { title: "A member signed in for the first time, by phone", detail: null };
    case "household.locale_updated":
      return { title: "The household's region, currency or time zone changed", detail: null };
    case "invitation.created":
      return { title: "An invitation was sent", detail: stringOr(metadata.role, null) };
    case "invitation.revoked":
      return { title: "An invitation was cancelled", detail: null };
    case "invitation.accepted":
      return { title: "An invitation was accepted", detail: null };
    case "child.created":
      return { title: "A child was added", detail: null };
    case "child.updated":
      return { title: "A child's details changed", detail: null };
    case "playbook.updated":
      return { title: "The playbook changed", detail: stringOr(metadata.outcomeKey, null) };
    case "responsibility.updated":
      return {
        title: "Who looks after something changed",
        detail: autonomyDetail(metadata),
      };
    case "policy.updated":
      return policyDescription(metadata);
    case "integration.connected":
      return { title: "An account was connected", detail: stringOr(metadata.provider, null) };
    case "integration.disconnected":
      return { title: "An account was disconnected", detail: stringOr(metadata.provider, null) };
    case "school.portal_connected":
      return { title: "A school portal was connected", detail: stringOr(metadata.username, null) };
    case "school.portal_disconnected":
      return { title: "A school portal was disconnected", detail: null };
    case "ai.key_set":
      return { title: "The household's own AI key was set", detail: stringOr(metadata.provider, null) };
    case "ai.key_removed":
      return { title: "The household's own AI key was removed", detail: "Back to the included assistant." };
    case "ai.voice_key_set":
      return { title: "The household's Gemini voice key was set", detail: "Google" };
    case "ai.voice_key_removed":
      return { title: "The household's Gemini voice key was removed", detail: null };
    case "voice.key_set":
      return { title: "The household's own speech key was set", detail: stringOr(metadata.provider, null) };
    case "voice.key_removed":
      return { title: "The household's own speech key was removed", detail: "Back to WonderHome's speech service." };
    case "voice.settings_changed":
      return { title: "The household's voice was changed", detail: stringOr(metadata.language, null) };
    case "voice.live_engine_changed":
      return { title: "A member's live-conversation engine was changed", detail: metadata.engine === "gemini_live" ? "Gemini Live" : "WonderHome" };
    case "privacy.export_requested":
      return { title: "A copy of the data was requested", detail: null };
    case "privacy.deletion_requested":
      return {
        title: "Deletion was requested",
        detail: typeof metadata.graceDays === "number" ? `Acts in ${metadata.graceDays} days unless cancelled.` : null,
      };
    case "privacy.deletion_cancelled":
      return { title: "A deletion was called off", detail: null };
    case "privacy.deletion_fulfilled":
      return { title: "A deletion request was fulfilled", detail: "What was theirs was deleted. What the household shares stayed." };
    case "privacy.request_refused":
      return { title: "A privacy request was refused", detail: null };
    case "developer_key.created":
      return {
        title: "A partner key was created",
        detail: Array.isArray(metadata.scopes) ? [stringOr(metadata.environment, null), (metadata.scopes as unknown[]).map(String).join(", ")].filter(Boolean).join(" · ") : null,
      };
    case "developer_key.revoked":
      return { title: "A partner key was revoked", detail: null };
    case "payment.refund_requested":
      return {
        title: "WonderHome support started a refund",
        detail: typeof metadata.amount === "number" && typeof metadata.currency === "string" ? `${metadata.amount} ${metadata.currency}` : null,
      };
    case "subscription.changed":
      // An Admin asking the provider to stop renewing (story 20-010): the plan
      // itself has not changed yet, so this says what did.
      if (metadata.source === "cancel_requested") {
        return { title: "The paid plan was set to end with its current period", detail: stringOr(metadata.to, null) };
      }
      return {
        title: "The household's plan changed",
        detail: [stringOr(metadata.from, null), stringOr(metadata.to, null)].filter(Boolean).join(" → ") || null,
      };
    case "support.access_granted":
      return {
        title: "Support was given access",
        detail: stringOr(metadata.reasonCode, "Read-only unless stated otherwise."),
      };
    case "platform.plan_updated":
      return { title: "A plan was changed", detail: stringOr(metadata.planKey, null) };
    case "platform.price_linked":
      return { title: "A price was linked to a payment provider", detail: stringOr(metadata.planKey, null) };
    case "platform.whatsapp_tested":
      return { title: "WhatsApp was tested", detail: stringOr(metadata.summary, null) };
    case "platform.email_tested":
      return { title: "A test email was sent", detail: metadata.kind === "sign-in" ? "Password reset" : "Reminders and invitations" };
    case "platform.saved_secrets_sealed":
      return { title: "Saved website passwords were encrypted", detail: typeof metadata.sealed === "number" ? String(metadata.sealed) : null };
    case "platform_admin.granted":
      return { title: "Someone was made platform staff", detail: stringOr(metadata.role, null) };
    case "platform_admin.role_changed":
      return { title: "A platform staff role changed", detail: [stringOr(metadata.from, null), stringOr(metadata.role, null)].filter(Boolean).join(" → ") || null };
    case "platform_admin.suspended":
      return { title: "Platform staff access ended", detail: stringOr(metadata.role, null) };
    case "feature_flag.changed":
      return {
        title: "A feature was turned " + (metadata.enabled ? "on" : "off"),
        detail: stringOr(metadata.flagKey, null),
      };
    case "homesend.intake_received":
      return { title: "Something was sent to HomeSend", detail: stringOr(metadata.source, null) };
    case "homesend.security_rejected":
      return { title: "A HomeSend upload was refused", detail: "It did not read as the file type it claimed to be." };
    case "homesend.applied":
      return { title: "HomeSend added something to the household", detail: stringOr(metadata.intakeId, null) };
    case "homesend.auto_added":
      return {
        title: metadata.confirmationState === "unconfirmed" ? "HomeSend added something and is still checking it" : "HomeSend added something on its own",
        detail: typeof metadata.confidence === "number" ? `${Math.round(metadata.confidence * 100)}% sure` : stringOr(metadata.source, null),
      };
    case "homesend.confirmed":
      return { title: metadata.how === "answers" ? "Answers confirmed something HomeSend added" : "Someone confirmed something HomeSend added", detail: null };
    case "homesend.dismissed":
      return { title: "A HomeSend item was dismissed", detail: null };
    case "homesend.undone":
      return { title: "A HomeSend addition was undone", detail: null };
    case "homesend.archived":
      return { title: "A HomeSend item was archived after 30 days", detail: "It is kept and can be restored." };
    case "homesend.auto_archived":
      return { title: "A HomeSend item that no longer applies was tidied away", detail: `${TIDY_REASON_WORDS[stringOr(metadata.reason, "") ?? ""] ?? "No longer applies"}${metadata.by === "ai" ? " · checked AI verdict" : ""}. It is kept and can be restored.` };
    case "homesend.kept_checking":
      return { title: "A HomeSend entry stays Checking until someone confirms it", detail: metadata.how === "default" ? "Nobody answered within a day; check it before paying." : null };
    case "homesend.added_checking":
      return { title: "Something sent in was added, marked Checking", detail: metadata.by === "default" ? "Nobody answered within a day; check it before paying." : null };
    case "homesend.health_filed_for":
      return { title: "A health document was filed for the person it names, marked Checking", detail: "Sent by someone an Admin allowed to file health records for others." };
    case "homesend.payment_recorded":
      return {
        title: metadata.outcome === "paid" ? "A bill was marked paid from a payment message" : "A payment from a payment message was recorded",
        detail: metadata.outcome === "conflict" ? "Its amount differs from the bill it looks like, so that bill was left as it was. Marked Checking." : "Marked Checking. WonderHome never pays; it only records what was paid.",
      };
    case "homesend.matched_update":
      return {
        title: metadata.mode === "cancel" ? "A bill on record was cancelled from a newer message" : metadata.mode === "flag" ? "A bill a message said was called off was kept, marked Checking" : "A bill on record was updated from a newer copy",
        detail: metadata.by === "default" ? "Nobody answered within a day; it is marked Checking, so check it before paying." : metadata.by === "at_once" ? "Updated at once from the newer copy, marked Checking, with Undo." : null,
      };
    case "needs_you.answered":
      return { title: "Someone answered a \"Needs you\" question", detail: stringOr(metadata.answer, null) };
    case "needs_you.defaulted":
      return { title: "A \"Needs you\" question's default applied after a day", detail: stringOr(metadata.answer, null) };
    case "homesend.restored":
      return { title: "An archived HomeSend item was restored", detail: null };
    case "homesend.archived_all":
      return { title: "Everything waiting in HomeSend was archived", detail: typeof metadata.count === "number" ? `${metadata.count} items. They are kept and can be restored.` : "They are kept and can be restored." };
    case "homesend.restored_all":
      return { title: "Archived HomeSend items were put back", detail: typeof metadata.count === "number" ? `${metadata.count} items` : null };
    case "homesend.removed":
      return { title: "A HomeSend item was removed", detail: typeof metadata.entries === "number" && metadata.entries > 0 ? "Its entry was undone with it. It is kept and can be restored." : "It is kept and can be restored." };
    case "finance.bill_removed":
      return { title: "A bill was removed from the list", detail: "Its recorded payments stay on Transactions." };
    case "finance.bill_added":
      return { title: "A bill was added", detail: stringOr(metadata.name, null) };
    case "finance.bill_changed":
      return { title: "A bill was edited", detail: stringOr(metadata.name, null) };
    case "finance.bill_marked_paid":
      return { title: metadata.partial === true ? "Part of a bill was marked paid" : "A bill was marked paid", detail: stringOr(metadata.period, null) };
    case "finance.autopay_recorded":
      return { title: "A bill was marked as paid by autopay", detail: "Checking until a payment message confirms it. WonderHome never pays." };
    case "finance.autopay_undone":
      return { title: "A payment marked by autopay was undone", detail: stringOr(metadata.periodLabel, null) };
    case "finance.bill_marked_unpaid":
      return { title: "A bill was marked as unpaid", detail: "Its payment came out of the totals." };
    case "finance.bill_file_added":
      return { title: "A file was attached to a bill", detail: null };
    case "finance.bill_file_removed":
      return { title: "A file was taken off a bill", detail: "It is kept, not deleted." };
    case "homesend.deleted":
      return { title: "A HomeSend item was deleted for good", detail: null };
    case "homesend.added_all_anyway":
      return {
        title: "Everything waiting in HomeSend was added anyway",
        detail: typeof metadata.added === "number" ? `${metadata.added} added as Checking, ${typeof metadata.kept === "number" ? metadata.kept : 0} kept waiting` : null,
      };
    case "homesend.added_anyway":
      return { title: "HomeSend added something on an Admin's say-so and is still checking it", detail: typeof metadata.confidence === "number" ? `${Math.round(metadata.confidence * 100)}% sure` : null };
    case "homesend.learned_forgotten":
      return { title: "HomeSend was told to forget what it learned", detail: typeof metadata.count === "number" ? `${metadata.count} forgotten. It will ask again.` : "It will ask again." };
    case "homesend.retry_requested":
      return { title: "A failed HomeSend item is being read again", detail: null };
    case "homesend.address_created":
      return { title: "A HomeSend email address was set up", detail: null };
    case "homesend.address_rotated":
      return { title: "The HomeSend email address was rotated", detail: "The old address stopped working." };
    case "homesend.address_revoked":
      return { title: "The HomeSend email address was turned off", detail: null };
    case "homesend.sender_held":
      return { title: "Mail from a new sender was set aside", detail: "Nothing in it is read until someone trusts the sender." };
    case "homesend.sender_trusted":
      return { title: "A new email sender was trusted", detail: "WonderHome will read mail from this sender." };
    case "homesend.sender_pre_trusted":
      return { title: "A known email sender was trusted", detail: "It is in your contacts, a child's school or a payee on record. Remove it from the approved senders to be asked instead." };
    case "homesend.sender_blocked":
      return { title: "An email sender was marked “Not ours”", detail: "Its mail is set aside." };
    case "homesend.allowlist_added":
      return { title: "An approved email sender was added", detail: "WonderHome will read mail from this sender." };
    case "homesend.allowlist_removed":
      return { title: "An approved email sender was removed", detail: "WonderHome will no longer read mail from this sender." };
    case "webhook.subscription_created":
      return { title: "A webhook was set up", detail: stringOr(metadata.url, null) };
    case "webhook.secret_rotated":
      return { title: "A webhook's signing secret was rotated", detail: "The old secret stopped working." };
    case "hometalk.executed":
      return { title: "WonderHome made a change someone asked for", detail: typeof metadata.source === "string" ? `Asked through ${metadata.source === "web" ? "the app" : metadata.source.replace(/_/g, " ")}${metadata.modality === "voice" ? " by voice" : ""}.` : null };
    case "voice_link.created":
      return { title: "A voice assistant was linked", detail: Array.isArray(metadata.scopes) ? `It may: ${(metadata.scopes as unknown[]).filter((scope): scope is string => typeof scope === "string").join(", ")}` : null };
    case "voice_link.revoked":
      return { title: "A voice assistant was unlinked", detail: "Every token it held stopped working." };
    case "whatsapp.connect_requested":
      return { title: "A WhatsApp connection was started", detail: "A one-time code was issued. Nothing is linked until it is sent from the phone." };
    case "whatsapp.linked":
      return { title: "A WhatsApp number was connected", detail: "What it sends arrives in HomeSend for review." };
    case "whatsapp.disconnected":
      return { title: "A WhatsApp number was disconnected", detail: "What it already sent stays in HomeSend." };
    case "webhook.subscription_disabled":
      return { title: "A webhook was turned off", detail: null };
    case "webhook.subscription_enabled":
      return { title: "A webhook was turned back on", detail: null };
    case "health.profile_updated":
      return { title: "A health profile's settings changed", detail: null };
    case "health.consent_granted":
      return { title: "Health data was shared with another member", detail: null };
    case "health.consent_revoked":
      return { title: "Health-data sharing was revoked", detail: null };
    case "health.appointment_created":
      return { title: "A health appointment was booked", detail: stringOr(metadata.appointmentType, null) };
    case "health.appointment_updated":
      return { title: "A health appointment's details changed", detail: null };
    case "health.appointment_status_changed":
      return { title: "A health appointment's status changed", detail: metadata.to ? `Now ${stringOr(metadata.to, "")}` : null };
    case "health.issue_created":
      return { title: "A health issue was recorded", detail: null };
    case "health.issue_updated":
      return { title: "A health issue's details changed", detail: null };
    case "health.issue_status_changed":
      return { title: "A health issue's status changed", detail: metadata.to ? `Now ${stringOr(metadata.to, "")}` : null };
    case "health.checkup_created":
      return { title: "A checkup was added", detail: stringOr(metadata.checkupType, null) };
    case "health.checkup_updated":
      return { title: "A checkup's details changed", detail: null };
    case "health.checkup_rescheduled":
      return { title: "A checkup's due date changed", detail: stringOr(metadata.nextDueOn, null) };
    case "health.checkup_completed":
      return { title: "A checkup was marked done", detail: stringOr(metadata.nextDueOn, "No repeat — removed.") };
    case "health.checkup_dismissed":
      return { title: "A checkup was removed", detail: null };
    case "health.checkup_reactivated":
      return { title: "A checkup was brought back", detail: null };
    case "health.record_created":
      return { title: "A health record was filed", detail: stringOr(metadata.recordType, null) };
    case "health.record_updated":
      return { title: "A health record's details changed", detail: null };
    case "health.record_archived":
      return { title: "A health record was removed", detail: null };
    case "health.record_reactivated":
      return { title: "A health record was brought back", detail: null };
    case "health.vital_recorded":
      return { title: "A reading was recorded", detail: stringOr(metadata.vitalType, null) };
    case "health.vital_updated":
      return { title: "A reading's details changed", detail: null };
    case "health.vital_archived":
      return { title: "A reading was removed", detail: null };
    case "health.vital_reactivated":
      return { title: "A reading was brought back", detail: null };
    case "health.routine_created":
      return { title: "A measurement routine was set up", detail: stringOr(metadata.vitalType, null) };
    case "health.routine_updated":
      return { title: "A measurement routine's details changed", detail: null };
    case "health.routine_completed":
      return { title: "A measurement routine was marked done", detail: stringOr(metadata.nextDueOn, null) };
    case "health.routine_dismissed":
      return { title: "A measurement routine was removed", detail: null };
    case "health.routine_reactivated":
      return { title: "A measurement routine was brought back", detail: null };
    case "health.fitness_goal_created":
      return { title: "A fitness goal was set", detail: stringOr(metadata.activityType, null) };
    case "health.fitness_goal_updated":
      return { title: "A fitness goal's details changed", detail: null };
    case "health.fitness_goal_dismissed":
      return { title: "A fitness goal was removed", detail: null };
    case "health.fitness_goal_reactivated":
      return { title: "A fitness goal was brought back", detail: null };
    case "health.fitness_session_logged":
      return { title: "A fitness session was logged", detail: stringOr(metadata.activityType, null) };
    case "health.fitness_session_updated":
      return { title: "A fitness session's details changed", detail: null };
    case "health.fitness_session_archived":
      return { title: "A fitness session was removed", detail: null };
    case "health.fitness_session_reactivated":
      return { title: "A fitness session was brought back", detail: null };
    default:
      // An event nobody has described is still shown. A trail that hides what
      // it cannot phrase is a trail with a hole in it.
      return { title: event.replace(/[._]/g, " "), detail: null };
  }
}

/**
 * The data-use policy is the one policy change worth naming on sight: it is
 * the household's answer to "what may leave this house".
 */
function policyDescription(metadata: Record<string, unknown>): { title: string; detail: string | null } {
  const version = typeof metadata.version === "number" ? `Version ${metadata.version}.` : null;

  if (metadata.category === "privacy") {
    return { title: "What the assistant may share changed", detail: version };
  }
  return {
    title: "A household rule changed",
    detail: [stringOr(metadata.category, null), version].filter(Boolean).join(" ") || null,
  };
}

function autonomyDetail(metadata: Record<string, unknown>): string | null {
  const outcome = stringOr(metadata.outcomeKey, null);
  const mode = stringOr(metadata.aiMode, null);
  if (!outcome && !mode) return null;
  return [outcome, mode ? `WonderHome may: ${mode}` : null].filter(Boolean).join(" · ");
}

function stringOr(value: unknown, fallback: string | null): string | null {
  return typeof value === "string" && value.length > 0 ? value : fallback;
}
