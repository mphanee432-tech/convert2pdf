import parser from "@typescript-eslint/parser";
export default [
  {
    ignores: [
      ".output/**",
      ".wxt/**",
      "test-results/**",
      "playwright-report/**",
    ],
  },
  {
    files: ["**/*.{js,mjs,ts,tsx}"],
    languageOptions: { parser, parserOptions: { ecmaFeatures: { jsx: true } } },
    rules: {
      "no-debugger": "error",
      "no-eval": "error",
      "no-implied-eval": "error",
      "no-constant-condition": "error",
      "no-unreachable": "error",
      "no-dupe-keys": "error",
    },
  },
];
