/**
 * Which build is answering: the first 12 characters of its commit, or null
 * where the build carries none (a developer's machine). The release pipeline
 * reads it to know that a version has reached the test site or the live one
 * (docs/releases.md). The repository is public, so the commit is no secret,
 * and nothing else about the deployment is said.
 */
export async function GET() {
  const commit = process.env.WONDERHOME_COMMIT_SHA || process.env.VERCEL_GIT_COMMIT_SHA;
  return Response.json({ version: commit?.slice(0, 12) || null }, { headers: { "cache-control": "no-store" } });
}

export const dynamic = "force-dynamic";
