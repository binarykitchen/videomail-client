import getNodeEnv from "./getNodeEnv.ts";
import { NodeEnvType } from "./NodeEnvType.ts";

function isProduction() {
  return getNodeEnv() === NodeEnvType.PRODUCTION;
}

export default isProduction;
