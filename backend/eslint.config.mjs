import js from "@eslint/js";
import globals from "globals";

export default [
  { ignores: ["node_modules", "coverage", "testAI.js", "testTranslation.js", "listModels.js"] },
  {
    files: ["**/*.js"],
    languageOptions: {
      ecmaVersion: 2023,
      sourceType: "commonjs",
      globals: { ...globals.node, ...globals.jest },
    },
    rules: {
      ...js.configs.recommended.rules,
      "no-unused-vars": ["warn", { argsIgnorePattern: "^_|^next$|^req$|^res$", caughtErrors: "none" }],
      "no-empty": ["warn", { allowEmptyCatch: true }],
    },
  },
];
