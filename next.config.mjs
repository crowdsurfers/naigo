/** @type {import('next').NextConfig} */
export default {
  reactStrictMode: true,
  // `npm run build:check` builds into .next-build so it never clobbers a running `next dev` (which owns .next)
  distDir: process.env.NEXT_DIST_DIR || ".next",
};
