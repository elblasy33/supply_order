"use client";

import { createContext, useContext } from "react";

const Ctx = createContext<ReadonlySet<string>>(new Set());
export function CanProvider({ permissions, children }: { permissions: string[]; children: React.ReactNode }) {
  return <Ctx value={new Set(permissions)}>{children}</Ctx>;
}
/** The signed-in user's permissions, to hide what they cannot use (the server checks them again). */
export const useCan = () => useContext(Ctx);
