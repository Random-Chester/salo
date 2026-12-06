/**
 * The commit a build should name. Vercel sets VERCEL_GIT_COMMIT_SHA for a deployment
 * from Git, so a deployed board shows the commit it was built from and a stale one is
 * visible at a glance. A checkout's own build (and CI, which compares its build to the
 * committed function) has no such commit to name: its own commit changes on every
 * commit, which would make the committed api/index.mjs drift, so it says "dev".
 */
export function buildVersion(env: NodeJS.ProcessEnv = process.env): string {
  const sha = (env.VERCEL_GIT_COMMIT_SHA ?? '').trim();
  return /^[0-9a-f]{7,40}$/i.test(sha) ? sha.slice(0, 7) : 'dev';
}
