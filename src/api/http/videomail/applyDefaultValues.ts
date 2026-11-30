import type { VideomailClientOptions } from "../../../types/options";
import type { PartialVideomail } from "../../../types/Videomail";

// Fields the host's defaults can fill in when its form leaves them empty.
const DEFAULT_FIELDS: readonly string[] = ["from", "to", "cc", "bcc", "subject", "body"];

// Returns a copy, so the caller's videomail stays as it was.
function applyDefaultValues(
  videomail: PartialVideomail,
  defaults: VideomailClientOptions["defaults"],
) {
  const newVideomail = { ...videomail };

  // TODO(types) Defaults are plain strings, but to, cc and bcc expect address lists.
  for (const name of DEFAULT_FIELDS) {
    const defaultValue = defaults[name];

    if (defaultValue && !newVideomail[name]) {
      newVideomail[name] = defaultValue;
    }
  }

  return newVideomail;
}

export default applyDefaultValues;
