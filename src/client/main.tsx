import { basePath } from "./paths";
import { lazy, Suspense, StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { clearIdentityRequests } from "./api";
const Page = lazy(() =>
  location.pathname === basePath + "/intro.html" || location.pathname === basePath + "/intro"
    ? import("./Intro") : import("./App"),
);
function stable(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) return "[" + value.map(stable).join(",") + "]";
  const row = value as Record<string, unknown>;
  return "{" + Object.keys(row).sort().map((key) => JSON.stringify(key) + ":" + stable(row[key])).join(",") + "}";
}
let lastSnapshot: string | undefined;
function LessonPage() {
  const [generation, setGeneration] = useState(0);
  useEffect(() => {
    const changed = (event: MessageEvent) => {
      if (event.source !== window.parent || event.origin !== location.origin) return;
      if (event.data?.type !== "rdfz:lesson-identity-changed") return;
      const snapshot = stable(event.data.student ?? null);
      if (snapshot === lastSnapshot) return;
      lastSnapshot = snapshot;
      clearIdentityRequests();
      setGeneration((value) => value + 1);
    };
    window.addEventListener("message", changed);
    return () => window.removeEventListener("message", changed);
  }, []);
  return <Suspense fallback={null}><Page key={generation} /></Suspense>;
}
createRoot(document.getElementById("root")!).render(<StrictMode><LessonPage /></StrictMode>);
