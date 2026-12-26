/**
 * How the release workflow gets past Vercel's sign-in on the test site.
 *
 * There is no stored key. GitHub signs a token saying "this is wonder-home's
 * release workflow, on main", good for a few minutes, and Vercel's Trusted
 * Sources lets that workflow through and nobody else (docs/releases.md). The
 * token goes only to the test site's own address, never to another host a page
 * calls, Supabase among them, and is masked in the log.
 */
export const TEST_HOST = "test.home.wonderapps.biz";
const HEADER = "x-vercel-trusted-oidc-idp-token";
const AUDIENCE = "https://github.com/luvchakra";

let kept = null;

async function token() {
  const ask = process.env.ACTIONS_ID_TOKEN_REQUEST_URL;
  const pass = process.env.ACTIONS_ID_TOKEN_REQUEST_TOKEN;
  if (!ask || !pass) return null;
  if (kept && Date.now() < kept.renewAt) return kept.token;

  const answer = await fetch(`${ask}&audience=${encodeURIComponent(AUDIENCE)}`, { headers: { authorization: `Bearer ${pass}` } });
  if (!answer.ok) throw new Error(`GitHub gave no token: ${answer.status}`);
  const { value } = await answer.json();
  console.log(`::add-mask::${value}`);
  const { exp } = JSON.parse(Buffer.from(value.split(".")[1], "base64url").toString("utf8"));
  kept = { token: value, renewAt: exp * 1000 - 90_000 };
  return value;
}

/**
 * The header that lets a request in, for the test site alone; nothing for any other address.
 * @param {string | undefined} address
 * @returns {Promise<Record<string, string>>}
 */
export async function testSiteHeaders(address) {
  if (!address) return {};
  const { protocol, hostname } = new URL(address);
  if (protocol !== "https:" || hostname !== TEST_HOST) return {};
  const value = await token();
  return value ? { [HEADER]: value } : {};
}
