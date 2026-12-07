import path from "node:path";

import { pluginStylus } from "@rsbuild/plugin-stylus";
import { RsdoctorRspackPlugin } from "@rsdoctor/rspack-plugin";
import { defineConfig, type LibConfig } from "@rslib/core";

import isProduction from "./etc/env/isProduction.ts";
import { NodeEnvType } from "./etc/env/NodeEnvType.ts";

const rootDir = process.cwd();

const resolvePath = (relativePath: string) => path.resolve(rootDir, relativePath);

const srcDir = resolvePath("src");
const tsConfig = resolvePath("tsconfig.build.jsonc");
const tsEntry = resolvePath(path.join(srcDir, "index.ts"));

/*
 * One syntax floor for all formats, Rsbuild's own web defaults 🌐
 *
 * They used to drift apart: CJS was ES2015, ESM claimed ES2020 yet kept ES2021
 * syntax, and UMD had no target at all, so it shipped ES2022 class fields.
 *
 * Runtime APIs aren't polyfilled. serialize-error's Object.hasOwn raises the real
 * floor to Chrome 93, Edge 93, Firefox 92 and Safari 15.4; the README's browser
 * compatibility section says so.
 */
const BROWSER_TARGETS = ["chrome >= 87", "edge >= 88", "firefox >= 78", "safari >= 14"];

/*
 * The CJS and UMD builds bundle our dependencies, so their syntax has to meet
 * BROWSER_TARGETS, too. Rsbuild skips node_modules by default, which let
 * non-error's private methods and nanoevents' ||= through. Our few dependencies
 * compile quickly, and this keeps holding should one of them update.
 */
const BUNDLED_DEPENDENCIES = [/[\\/]node_modules[\\/]/u];

const ESM_BUILD: LibConfig = {
  id: "esm",
  format: "esm",
  syntax: BROWSER_TARGETS,
  dts: true,
  output: {
    distPath: {
      root: "./dist/esm/",
    },
  },
};

const CJS_BUILD: LibConfig = {
  id: "cjs",
  format: "cjs",
  syntax: BROWSER_TARGETS,
  // CommonJS needs its own .d.cts declarations: given the ESM ones, TypeScript
  // treats require() of this package as an ESM import and fails.
  dts: {
    autoExtension: true,
  },
  source: {
    include: BUNDLED_DEPENDENCIES,
  },
  output: {
    // Bundle dependencies so consumers need no extra require() calls.
    autoExternal: false,
    // Rslib leaves library code readable unless asked. Bundled builds are
    // often served as-is, so shrink them here.
    minify: true,
    // Bundled dependencies come with licenses that require keeping their notices.
    legalComments: "linked",
    distPath: {
      root: "./dist/cjs/",
    },
  },
};

// Same API and declarations, but emit the stylesheet instead of injecting it.
function withExternalStyles(build: LibConfig) {
  return {
    ...build,
    id: `${build.format}-external-styles`,
    dts: false,
    output: {
      ...build.output,
      injectStyles: false,
      ...(build.format === "esm" && { copy: [resolvePath("etc/style.d.ts")] }),
      distPath: {
        root: `./dist/no-inline-styles/${build.format}/`,
      },
    },
  };
}

export default defineConfig({
  lib: [
    ESM_BUILD,
    CJS_BUILD,
    {
      format: "umd",
      umdName: "VideomailClient",
      syntax: BROWSER_TARGETS,
      source: {
        include: BUNDLED_DEPENDENCIES,
      },
      output: {
        // Bundle dependencies so consumers need no extra require() calls.
        autoExternal: false,
        // The Ninja Forms plugin serves this file unchanged as index-min.js,
        // so it has to arrive minified.
        minify: true,
        // Bundled dependencies come with licenses that require keeping their notices.
        legalComments: "linked",
        distPath: {
          root: "./dist/umd/",
        },
      },
    },
    withExternalStyles(ESM_BUILD),
    withExternalStyles(CJS_BUILD),
  ],
  mode: isProduction() ? NodeEnvType.PRODUCTION : NodeEnvType.DEVELOPMENT,
  output: {
    target: "web",
    injectStyles: true,
    legalComments: "none",
  },
  source: {
    entry: {
      index: tsEntry,
    },
    tsconfigPath: tsConfig,
  },
  // No Node polyfills: browser code sticks to Web APIs, so bundles stay lean.
  plugins: [pluginStylus()],
  tools: {
    htmlPlugin: false,
    rspack: (_config, { appendPlugins }) => {
      // Enable with npm run build:prod:doc.
      if (process.env.RSDOCTOR) {
        appendPlugins(new RsdoctorRspackPlugin({}));
      }
    },
  },
});
