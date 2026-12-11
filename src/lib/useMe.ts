import { useEffect, useState } from "react";
import { api } from "./client";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Any = any;

export function useMe() {
  const [d, setD] = useState<Any>(null);
  const [err, setErr] = useState("");
  useEffect(() => {
    api("/api/me").then(setD).catch((e) => setErr(e.message));
  }, []);
  return { d, err };
}
