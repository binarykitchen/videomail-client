/*
 * JSON.stringify() that survives circular data, like the fast-safe-stringify superagent
 * used: a reference back to an ancestor becomes "[Circular]" instead of throwing.
 * Shared references that aren't circular are written out as usual.
 */
function stringifyJson(value: unknown) {
  // The objects on the path from the root down to the value being written.
  const ancestors: unknown[] = [];

  return JSON.stringify(
    value,
    /** @this {unknown} The object holding `nested`, see JSON.stringify's replacer. */
    function replaceCircular(this: unknown, _key: string, nested: unknown) {
      if (typeof nested !== "object" || nested === null) {
        return nested;
      }

      // Leave the branches we're done with, so siblings don't look circular.
      while (ancestors.length > 0 && ancestors[ancestors.length - 1] !== this) {
        ancestors.pop();
      }

      if (ancestors.includes(nested)) {
        return "[Circular]";
      }

      ancestors.push(nested);
      return nested;
    },
  );
}

export default stringifyJson;
