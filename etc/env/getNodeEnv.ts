import { NodeEnvType } from "./NodeEnvType.ts";

/*
 * For our build configs only, which run in Node. Hence etc, not src, whose browser code
 * gets type-checked without Node's types, see tsconfig.build.jsonc.
 *
 * Never call this from browser code: once bundled, process.env is a shim that can't
 * see the host app's NODE_ENV (see verbose in src/options.ts).
 */
function getNodeEnv() {
  if (!process.env.NODE_ENV) {
    return NodeEnvType.DEVELOPMENT;
  }

  return process.env.NODE_ENV;
}

export default getNodeEnv;
