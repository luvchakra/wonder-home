/**
 * Which build is answering: the first 12 characters of its commit, or null
 * where the build carries none (a developer's machine). The release pipeline
 * reads it to know that a version has reached the test site or the live one
 * (docs/releases.md). The repository is public, so the commit is no secret,
 * and nothing else about the deployment is said.
 *
 * Made once with each build and served as a file: a release asks for it every
 * few seconds, and that must cost no server time (docs/vercel-usage.md).
 */
export async function GET() {
  const commit = process.env.WONDERHOME_COMMIT_SHA || process.env.VERCEL_GIT_COMMIT_SHA;
  return Response.json({ version: commit?.slice(0, 12) || null });
}

export const dynamic = "force-static";
