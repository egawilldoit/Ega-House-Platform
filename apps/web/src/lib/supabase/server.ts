import { cache } from "react";
import { createServerClient, type CookieOptions } from "@supabase/ssr";
import { cookies, headers } from "next/headers";

import type { McpDatabase } from "@/lib/mcp/mcp-database.types";
import { getSupabaseCookieOptions } from "@/lib/supabase/cookie-options";
import type { Database } from "@/lib/supabase/database.types";

function getEnv(name: "NEXT_PUBLIC_SUPABASE_URL" | "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY") {
  const value = process.env[name];

  if (!value) {
    throw new Error(`Missing env.${name}`);
  }

  return value;
}

/**
 * One Supabase client per request. React `cache()` memoizes `cookies()`,
 * `headers()` and `createServerClient()` for a single RSC/server request
 * instead of rebuilding the client at every service call site; it never
 * retains a client across requests or users.
 */
export const createClient = cache(async () => createRequestClient<Database>());

export const createMcpSettingsClient = cache(async () =>
  createRequestClient<McpDatabase>(),
);

async function createRequestClient<Schema>() {
  const cookieStore = await cookies();
  const headersList = await headers();
  const hostname =
    headersList.get("x-forwarded-host") ?? headersList.get("host");
  const supabaseUrl = getEnv("NEXT_PUBLIC_SUPABASE_URL");
  const supabasePublishableKey = getEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY");

  return createServerClient<Schema>(supabaseUrl, supabasePublishableKey, {
    cookieOptions: getSupabaseCookieOptions(hostname),
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(cookiesToSet: { name: string; value: string; options: CookieOptions }[]) {
        try {
          cookiesToSet.forEach(({ name, value, options }) => {
            cookieStore.set(name, value, options);
          });
        } catch {
          // Server Components cannot always write cookies.
          // Middleware can be added later to handle session refreshes.
        }
      },
    },
  });
}
