import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router";
import { LazyMotion, MotionConfig } from "motion/react";

/** Motion's animation code loads after the first paint, so the app opens as fast as before. */
const motionFeatures = () => import("./motionFeatures.ts").then((m) => m.default);
import { App } from "./App.tsx";
import "./i18n/index.ts";
import { applyStoredPrefs } from "./prefs.ts";
import { registerServiceWorker } from "./pwa.ts";
import "./styles/base.css";

applyStoredPrefs();
registerServiceWorker();

const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: 1, refetchOnWindowFocus: true } },
});

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <LazyMotion features={motionFeatures} strict>
          <MotionConfig reducedMotion="user" transition={{ type: "spring", bounce: 0.18, duration: 0.4 }}>
            <App />
          </MotionConfig>
        </LazyMotion>
      </BrowserRouter>
    </QueryClientProvider>
  </StrictMode>,
);
