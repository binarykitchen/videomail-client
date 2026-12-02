import { NodeEnvType } from "../../types/env.ts";

/*
 * For our build configs only, which run in Node.
 *
 * Never call this from browser code: once bundled, process.env is a shim that can't
 * see the host app's NODE_ENV (see verbose in options.ts).
 */
function getNodeEnv() {
  if (!process.env.NODE_ENV) {
    return NodeEnvType.DEVELOPMENT;
  }

  return process.env.NODE_ENV;
}

export default getNodeEnv;
