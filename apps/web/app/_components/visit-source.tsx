"use client";

import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";

import { publicPage } from "@wonderhome/core/marketing/member-source";

import { sendMemberSourceAction } from "../(auth)/member-source-actions";
import { forgetVisitSource, keepVisitSource, readVisitSource } from "../_lib/visit-source";

/**
 * Notes where a visit came from on its first public page, and hands it over
 * once the person is past the way in (HOME-99). Google sign-in leaves and
 * returns in the same tab, so what was noted is still here. Draws nothing.
 */
export function VisitSource() {
  const pathname = usePathname();
  const asked = useRef(false);

  useEffect(() => {
    if (publicPage(pathname)) {
      keepVisitSource();
      return;
    }
    const kept = readVisitSource();
    if (!kept || asked.current) return;
    asked.current = true;
    sendMemberSourceAction(kept).then(
      (settled) => {
        if (settled) forgetVisitSource();
        // Not signed in yet: ask again on a later screen.
        else asked.current = false;
      },
      () => undefined,
    );
  }, [pathname]);

  return null;
}

/** Carries the note with an email sign-up, whose emailed link may open in another browser. */
export function VisitSourceField() {
  const field = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const input = field.current;
    const form = input?.form;
    if (!input || !form) return;
    // Read as the form is sent: React empties the form's fields after each try.
    const fill = (event: FormDataEvent) => event.formData.set(input.name, readVisitSource());
    form.addEventListener("formdata", fill);
    return () => form.removeEventListener("formdata", fill);
  }, []);

  return <input ref={field} type="hidden" name="memberSource" defaultValue="" />;
}
