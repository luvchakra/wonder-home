"use server";

import { z } from "zod";

import { adminClientFor, adminGrant } from "@wonderhome/core/db/admin-context";
import { getVerifiedUser } from "@wonderhome/core/db/server";
import { recordMemberSource } from "@wonderhome/core/marketing/member-source-record";

const sentSchema = z.string().min(1).max(400);

/**
 * Where a new member came from, sent once by the tab they joined in after
 * their first sign-in (HOME-99). Only ever about the account that is signed
 * in; an account that already has one, or is older than a day, is left alone.
 *
 * Answers whether the tab may forget it.
 */
export async function sendMemberSourceAction(sent: string): Promise<boolean> {
  const user = await getVerifiedUser();
  if (!user) return false;
  const note = sentSchema.safeParse(sent);
  if (!note.success) return true;
  return recordMemberSource(() => adminClientFor(adminGrant.signedRequest("supabase-auth", "save where a new account came from")), user.id, note.data);
}
