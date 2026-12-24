"use client";

import { Oops } from "@/components/oops";

export default function ScreenError(props: { error: unknown; retry: () => void }) {
  return <Oops {...props} />;
}
