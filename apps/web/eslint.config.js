import config from "@mainquest/config/eslint";
import { defineConfig } from "eslint/config";

export default defineConfig([
  config,
  {
    files: ["src/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-syntax": [
        "error",
        {
          selector: "JSXAttribute[name.name=/^(className|style)$/]",
          message: "Screens are built from @mainquest/ui components, not their own styles.",
        },
        {
          selector: "ImportDeclaration[source.value=/^\\.{1,2}\\/.*\\.css$/]",
          message: "Styles live in @mainquest/ui.",
        },
      ],
    },
  },
]);
