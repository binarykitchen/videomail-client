import encodeFormPairs from "./encodeFormPairs";

/*
 * Encodes form data exactly like superagent did, with qs and
 * { indices: false, strictNullHandling: true }. Host servers get the same bytes:
 *
 *   { to: ["a", "b"], videomail: { key: "k1" }, note: null }
 *   → to=a&to=b&videomail%5Bkey%5D=k1&note
 *
 * PHP and most form parsers turn those brackets back into nested objects.
 * A plain URLSearchParams would have sent videomail=[object Object] instead.
 */
function stringifyForm(formData: Record<string, unknown>) {
  return Object.entries(formData)
    .flatMap(([key, value]) => encodeFormPairs(key, value))
    .join("&");
}

export default stringifyForm;
