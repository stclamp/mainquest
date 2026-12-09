import "@mainquest/ui/styles.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App.js";
import { setLanguage, startingLanguage } from "./i18n.js";

const root = document.getElementById("root");
if (!root) throw new Error("The page has no #root element.");

await setLanguage(startingLanguage());

createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
