import "@fontsource-variable/inter";
import "./styles.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App.js";
import { detectLanguage, setLanguage } from "./i18n.js";

const root = document.getElementById("root");
if (!root) throw new Error("The page has no #root element.");

await setLanguage(detectLanguage(navigator.language));

createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
