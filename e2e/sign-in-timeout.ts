/**
 * How long a spec waits for the sign-in form to land on its page.
 *
 * Signing in is a server action that answers with the signed-in page already
 * rendered, so the wait covers the password check and that page's first
 * render, every read a round trip from the runner to the test project in
 * ap-south-1. With four workers at once, the nightly saw it pass 5 s (the
 * default) on 2026-12-12, 14, 15 and 16; the 16th's trace shows the sign-in
 * request still in flight, not a wrong page. Waiting longer changes nothing a passing run checks: a sign-in
 * that fails still stays on /sign-in and the expectation still fails.
 * On 22 and 23 December 2026 the project's database was slow enough to pass 15 s too.
 */
export const SIGN_IN_TIMEOUT = 45_000;
