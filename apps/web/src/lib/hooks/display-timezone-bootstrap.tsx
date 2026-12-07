"use client";

import { useEffect } from "react";

import { setDisplayTimezone } from "@/lib/presentation-format";

/**
 * Installs the owner's server-resolved EGA House timezone into the central
 * formatter store for the client session without any client-side HTTP fetch.
 */
export function DisplayTimezoneBootstrap({
  initialTimezone,
}: {
  initialTimezone?: string | null;
}) {
  useEffect(() => {
    if (initialTimezone) {
      setDisplayTimezone(initialTimezone);
    }
  }, [initialTimezone]);

  return null;
}
