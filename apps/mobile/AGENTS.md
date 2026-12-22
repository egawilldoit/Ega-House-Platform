# Mobile App Agent Instructions

Scope: `apps/mobile/`. This extends the root [`AGENTS.md`](../../AGENTS.md) and
[`packages` instructions](../../packages/AGENTS.md) where shared packages are
consumed.

## v1 boundaries

- Import only `@ega/api-client`, `@ega/contracts`, and `@ega/domain` from the
  workspace. Never import `@ega/application`, `@ega/data-access`, `apps/web`,
  `apps/server`, `src/db`, `drizzle-orm`, or `@supabase/*`.
- Keep `packages/contracts`, `packages/domain`, and `packages/api-client` free of
  Expo, React, React Native, and native module imports. Platform code belongs here.
- Root `package-lock.json` is the only lockfile. Use npm workspaces; never add a
  nested lockfile or pnpm/bun.

## Local notifications

- All local notifications go through `src/features/notifications/`. The timer
  chronometer stays in `timerNotificationService.ts`; scheduled tracking nudges
  and task reminders are owned by `trackingNotifications.ts`.
- Feature code never imports `modules/ega-timer-notification` native internals or
  `expo-notifications` directly. One owner per notification kind prevents
  duplicate alerts.

## Proof

```text
npm run mobile:typecheck
npm run mobile:test
npx expo-doctor
```

No native build (Gradle, `expo run:android`, EAS) is implied by these checks.
Release builds are shrunk by R8, which can break code that tests and a successful
compile accept. The `Mobile Android Launch Smoke` workflow opens the release app
on an emulator; it must pass before a release APK is handed over.
