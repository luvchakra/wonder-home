# A sitemap, so Google can find the public pages

**Why:** Search Console said on 2026-12-28 that `home.wonderapps.biz` was "unknown to Google", though its live test could open the page.

## What was found
- There was no sitemap, and `robots.txt` named none.
- Without a session, `/sitemap.xml` would have been sent to sign-in by the middleware.
- `robots.txt` let Google read the pages but not `/_next/static/`, so it could not load their styles and scripts.
- The landing page and `/legal` named no canonical address.
- Nothing public says noindex by mistake: `/`, `/legal` and `/careers` say "index, follow". Sign-in, sign-up and an applicant's status page are kept out on purpose.
- Vercel's "AI bots" firewall rule doesn't cover Googlebot. Vercel lists it as a search engine crawler, and the rule denies only AI crawlers and AI assistants. The other firewall rule is for one report address only.

## What was done
- `app/sitemap.ts` lists `/`, `/legal` and `/careers`, from the same list `robots.txt` uses (`security/exposure.ts`). It is built once per release, so reading it uses no server time.
- `robots.txt` names the sitemap, and lets search engines load the sitemap, built assets and saved brand pictures. AI crawlers are still refused everything.
- `/sitemap.xml` is public and skips the middleware.
- `/` and `/legal` name their canonical address.

## Verified
Core security tests (308) and the middleware, route and cache tests (25), type check, lint on the changed app files, production build and bundle check. On a local production build: the sitemap answers 200 with the three addresses, and each page's robots and canonical tags are as above.

## Open
- Not live: held for the next grouped release (`docs/vercel-usage.md`).
- Once live, WonderApps submits `https://home.wonderapps.biz/sitemap.xml` in Search Console. Google decides when, and whether, to index.
- Single job pages (`/careers/<id>`) are not in the sitemap; Google may follow the links from `/careers`.
