import { pluginStylus } from "@rsbuild/plugin-stylus";
import { defineConfig } from "@rslib/core";

import { NodeEnvType } from "../src/types/env.ts";
import isProduction from "../src/util/env/isProduction.ts";

export default defineConfig({
  // No Node polyfills, same as our library build: stories run on Web APIs only.
  plugins: [pluginStylus()],
  mode: isProduction() ? NodeEnvType.PRODUCTION : NodeEnvType.DEVELOPMENT,
});
