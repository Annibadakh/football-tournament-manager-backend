const js = require("@eslint/js");
const globals = require("globals");
const prettier = require("eslint-config-prettier");

module.exports = [
  { ignores: ["node_modules", "coverage"] },
  { files: ["**/*.mjs"], languageOptions: { sourceType: "module" } },
  js.configs.recommended,
  {
    files: ["**/*.js"],
    languageOptions: {
      ecmaVersion: "latest",
      sourceType: "commonjs",
      globals: { ...globals.node },
    },
    rules: {
      "no-unused-vars": ["error", { argsIgnorePattern: "^_", caughtErrors: "none" }],
      "no-console": ["warn", { allow: ["error"] }],
      eqeqeq: ["error", "always", { null: "ignore" }],
      "prefer-const": "error",
    },
  },
  {
    files: ["tests/**/*.js", "vitest.config.mjs"],
    languageOptions: { sourceType: "module", globals: { ...globals.node, ...globals.vitest } },
  },
  // Command-line scripts print their results
  { files: ["scripts/**/*.js", "data-scripts/**/*.js"], rules: { "no-console": "off" } },
  // API suites (tests/api): scripts run with node against a live server
  {
    files: ["tests/api/**/*.mjs", "tests/api/**/*.cjs"],
    languageOptions: { ecmaVersion: "latest", globals: { ...globals.node } },
    rules: {
      // Suites keep a few setup values for readability; they strip ANSI colours from the server log
      "no-unused-vars": "warn",
      "no-control-regex": "off",
    },
  },
  {
    files: ["tests/api/**/*.cjs"],
    languageOptions: { sourceType: "commonjs" },
  },
  prettier,
];
