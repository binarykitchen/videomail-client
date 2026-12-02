import deepmerge from "deepmerge";

import defaultOptions from "../../options";
import type {
  PartialVideomailClientOptions,
  VideomailClientOptions,
} from "../../types/options";
import CollectLogger from "../CollectLogger";
import isMergeable from "../isMergeable";

function mergeWithDefaultOptions(options: PartialVideomailClientOptions = {}) {
  const newOptions = deepmerge(defaultOptions, options, {
    arrayMerge(_destination, source) {
      return source;
    },
    isMergeableObject: isMergeable,
  }) as VideomailClientOptions;

  // Repack logger instance
  const collectLogger = new CollectLogger(newOptions);
  newOptions.logger = collectLogger;

  // No test-only override any more: verbose is off by default, so tests stay quiet anyway.
  return newOptions;
}

export default mergeWithDefaultOptions;
