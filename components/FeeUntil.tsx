"use client";

import { useSyncExternalStore, type ReactNode } from "react";

const never = () => () => {};

/** The pages are static. If the daily check ever stops, a number still leaves the screen on its last valid day. */
export function FeeUntil({ last, children, otherwise }: { last: string; children: ReactNode; otherwise: ReactNode }) {
  const valid = useSyncExternalStore(never, () => new Date().toISOString().slice(0, 10) <= last, () => true);
  return valid ? children : otherwise;
}
