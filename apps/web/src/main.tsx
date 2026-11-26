import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import "./index.css";
import { useLanguage } from "./strings";

/** Remounts the app when the language changes, so every string is read again. */
function Root() {
  const language = useLanguage();
  return <App key={language} />;
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Root />
  </StrictMode>,
);
