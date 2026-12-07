// Vercel's Hono preset only recognizes app/index/server entrypoints that import
// "hono" (see vercel/packages/hono/src/build.ts). The real runtime artifact is
// the self-contained index.js bundle produced by `npm run build:vercel`, so this
// shim satisfies framework detection while delegating to that bundle.
import "hono";

export { default } from "./index.js";
