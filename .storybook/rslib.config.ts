import { pluginStylus } from "@rsbuild/plugin-stylus";
import { defineConfig } from "@rslib/core";

import isProduction from "../etc/env/isProduction.ts";
import { NodeEnvType } from "../etc/env/NodeEnvType.ts";

export default defineConfig({
  // No Node polyfills, same as our library build: stories run on Web APIs only.
  plugins: [pluginStylus()],
  mode: isProduction() ? NodeEnvType.PRODUCTION : NodeEnvType.DEVELOPMENT,
});
