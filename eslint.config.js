// @ts-check

import js from "@eslint/js";
import eslintComments from "@eslint-community/eslint-plugin-eslint-comments/configs";
import vitest from "@vitest/eslint-plugin";
import { defineConfig, globalIgnores } from "eslint/config";
import eslintCompat from "eslint-plugin-compat";
import eslintDeMorgan from "eslint-plugin-de-morgan";
import eslintDepend from "eslint-plugin-depend";
import eslintImportX from "eslint-plugin-import-x";
import eslintNoUnsanitized from "eslint-plugin-no-unsanitized";
import eslintPackageJson from "eslint-plugin-package-json";
import eslintRegexpPlugin from "eslint-plugin-regexp";
import eslintSimpleImportSort from "eslint-plugin-simple-import-sort";
import eslintStorybook from "eslint-plugin-storybook";
import globals from "globals";
import tseslint from "typescript-eslint";

// Good reference:
// https://github.com/dustinspecker/awesome-eslint#readme

const CLIENT_ONLY_FILES = "./src/**/*.{js,ts}";
const TEST_ONLY_FILES = "./src/**/__tests__/**";
const STORY_FILES = "./src/stories/**";
const STORYBOOK_FILES = "./.storybook/**/*.{js,ts}";

const ALL_FILES = [
  CLIENT_ONLY_FILES,
  STORYBOOK_FILES,
  // Root level files
  "./*.{js,ts}",
  // Scripts
  "./etc/**/*.{js,ts}",
];

/*
 * The runtime floor from the README's browser compatibility section 📱
 *
 * Higher than BROWSER_TARGETS in rslib.config.ts, the syntax floor, as nothing polyfills
 * runtime APIs. iOS Safari counts on its own: every iPhone browser and our iOS app run on
 * its WebKit. Guarded APIs need an eslint-disable comment saying where the guard is.
 *
 * This catches Web APIs, like navigator.wakeLock. Built-ins, like Object.groupBy, are
 * up to TypeScript's ES2022 library in tsconfig.build.json.
 */
const RUNTIME_BROWSERS = [
  "chrome >= 93",
  "edge >= 93",
  "firefox >= 92",
  "safari >= 15.4",
  "ios_saf >= 15.4",
  "and_chr >= 93",
];

/*
 * eslint-plugin-storybook's own types add `files?: undefined` and `plugins?: undefined`
 * to its configs. ESLint takes them, but exactOptionalPropertyTypes doesn't, so they get
 * ESLint's own config type.
 */
const STORYBOOK_CONFIGS = /** @type {import("eslint").Linter.Config[]} */ (
  /** @type {unknown} */ (eslintStorybook.configs["flat/recommended"])
);

/*
  ESLint plugins have different config shapes. Use npm run lint:inspect to see what applies.
  Start with their recommended defaults. Narrow file patterns if linting gets slow.
*/
export default defineConfig([
  globalIgnores([
    "dist",
    "storybook-static",
    // The HTML coverage report from npm run test:coverage.
    "coverage",
    ".storybook/public/mockServiceWorker.js",
  ]),
  {
    name: "stale eslint-disable and inline config comments",
    linterOptions: {
      reportUnusedDisableDirectives: "error",
      reportUnusedInlineConfigs: "error",
    },
  },
  eslintDeMorgan.configs.recommended,
  eslintPackageJson.configs.recommended,
  eslintRegexpPlugin.configs["flat/recommended"],
  eslintImportX.flatConfigs.recommended,
  ...STORYBOOK_CONFIGS,
  {
    name: "eslint-disable comments explain themselves",
    ...eslintComments.recommended,
    rules: {
      ...eslintComments.recommended.rules,
      "@eslint-community/eslint-comments/require-description": "error",
    },
  },
  {
    name: "browser support of the library's code",
    ...eslintCompat.configs["flat/recommended"],
    files: [CLIENT_ONLY_FILES],
    // Tests run in Node, and stories don't ship with the package.
    ignores: [TEST_ONLY_FILES, STORY_FILES],
    settings: {
      browsers: RUNTIME_BROWSERS,
    },
  },
  {
    name: "unsanitised HTML in DOM sinks",
    ...eslintNoUnsanitized.configs.recommended,
    files: [CLIENT_ONLY_FILES],
    ignores: [TEST_ONLY_FILES],
    rules: {
      "no-unsanitized/method": "error",
      // DOMPurify, imported as purify, is our sanitiser, see Container.submitAll().
      "no-unsanitized/property": ["error", { escape: { methods: ["purify.sanitize"] } }],
    },
  },
  {
    name: "global eslint rules for all source files",
    ...js.configs.all,
    files: ALL_FILES,
    rules: {
      ...js.configs.all.rules,
      camelcase: "off",
      "capitalized-comments": "off",
      "class-methods-use-this": "off",
      complexity: "off",
      "consistent-return": "off",
      "default-param-last": "off",
      "func-names": "off",
      "func-style": "off",
      "id-length": "off",
      "init-declarations": "off",
      "max-depth": "off",
      "max-lines": "off",
      "max-lines-per-function": "off",
      "max-params": "off",
      "max-statements": "off",
      "new-cap": "off",
      "no-console": "off",
      "no-debugger": "warn",
      "no-duplicate-imports": "off",
      "no-inline-comments": "off",
      "no-lonely-if": "off",
      "no-magic-numbers": "off",
      "no-multi-assign": "off",
      "no-negated-condition": "off",
      "no-nested-ternary": "off",
      "no-plusplus": "off",
      "no-shadow": "off",
      "no-ternary": "off",
      "no-undefined": "off",
      "no-use-before-define": "off",
      "no-void": "off",
      "no-new": "off",
      "no-warning-comments": "off",
      "one-var": "off",
      "prefer-arrow-callback": "off",
      "prefer-destructuring": "off",
      "prefer-named-capture-group": "off",

      // Use simple-import-sort below for autofixable import sorting.
      "sort-imports": "off",
      "sort-keys": "off",
    },
  },
  {
    name: "general language options",
    files: ALL_FILES,
    languageOptions: {
      /*
       * Only tunes a few ESLint rules and the globals of plain JS files. TypeScript
       * parses newer syntax regardless, so this can't protect older browsers: the
       * build's browser target is BROWSER_TARGETS in rslib.config.ts.
       */
      ecmaVersion: 2020,
      globals: {
        ...globals.browser,
      },
      parser: tseslint.parser,
      parserOptions: {
        ecmaFeatures: {
          impliedStrict: true,
        },
        project: ["./tsconfig.json"],
        tsconfigRootDir: import.meta.dirname,
      },
    },
  },
  {
    name: "client-only language options",
    files: [CLIENT_ONLY_FILES],
    languageOptions: {
      globals: {
        ...globals.browser,
      },
    },
  },
  // Import plugin setup and recommended rules.
  {
    files: ALL_FILES,
    plugins: {
      "import-x": eslintImportX,
    },
    extends: [
      eslintImportX.flatConfigs.recommended,
      eslintImportX.flatConfigs.typescript,
    ],
    rules: {
      ...eslintImportX.flatConfigs.recommended.rules,
      "import-x/no-named-as-default-member": "off",
      "import-x/no-cycle": "error",
    },
  },
  {
    name: "depend",
    plugins: {
      depend: eslintDepend,
    },
    extends: ["depend/flat/recommended"],
  },
  {
    name: "sort imports and exports",
    plugins: {
      "simple-import-sort": eslintSimpleImportSort,
    },
    rules: {
      "simple-import-sort/imports": "error",
      "simple-import-sort/exports": "error",
    },
  },
  {
    files: [TEST_ONLY_FILES],
    ...vitest.configs.recommended,
    rules: {
      ...vitest.configs.recommended.rules,
      "vitest/prefer-expect-assertions": "off",
      "vitest/max-expects": ["error", { max: 1 }],
      "vitest/prefer-lowercase-title": "off",
      "vitest/prefer-describe-function-title": "off",
      // Allow hooks inside test files
      "vitest/no-hooks": [
        "error",
        { allow: ["beforeAll", "afterAll", "beforeEach", "afterEach"] },
      ],
    },
  },
  {
    name: "Source code files with TypeScript",
    files: ALL_FILES,
    extends: [tseslint.configs.strictTypeChecked, tseslint.configs.stylisticTypeChecked],
    // TODO Consider removing some of these OFF-rules over time
    rules: {
      // Mark type-only imports, so import-x/no-cycle only sees real runtime dependencies.
      "@typescript-eslint/consistent-type-imports": "error",

      "@typescript-eslint/no-dynamic-delete": "off",
      "@typescript-eslint/no-explicit-any": "off",
      "@typescript-eslint/no-empty-function": "off",
      "@typescript-eslint/no-unnecessary-type-arguments": "off",

      // See https://github.com/orgs/react-hook-form/discussions/8622#discussioncomment-4060570
      "@typescript-eslint/no-misused-promises": [
        2,
        {
          checksVoidReturn: {
            attributes: false,
          },
        },
      ],

      "@typescript-eslint/no-unsafe-argument": "off",
      "@typescript-eslint/no-unsafe-assignment": "off",
      "@typescript-eslint/no-unsafe-call": "off",
      "@typescript-eslint/no-unsafe-member-access": "off",
      "@typescript-eslint/no-unsafe-return": "off",
      "@typescript-eslint/prefer-nullish-coalescing": "off",

      // Prefix intentionally unused parameters with "_".
      "@typescript-eslint/no-unused-vars": [
        "error",
        {
          args: "all",
          argsIgnorePattern: "^_",
          caughtErrors: "all",
          caughtErrorsIgnorePattern: "^_",
          destructuredArrayIgnorePattern: "^_",
          ignoreRestSiblings: true,
          varsIgnorePattern: "^_",
        },
      ],
      "@typescript-eslint/restrict-template-expressions": "off",
    },
  },
]);
