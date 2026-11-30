import encodeFormComponent from "./encodeFormComponent";
import isFormPrimitive from "./isFormPrimitive";

// Annotated, because TypeScript can't infer the type of a function that calls itself.
function encodeFormPairs(key: string, value: unknown): string[] {
  if (value instanceof Date) {
    return encodeFormPairs(key, value.toISOString());
  }

  if (value === null) {
    // A bare key without "=", which is how qs's strictNullHandling marks null.
    return [encodeFormComponent(key)];
  }

  if (Array.isArray(value)) {
    return value.flatMap((item) => encodeFormPairs(key, item));
  }

  if (typeof value === "object") {
    return Object.entries(value).flatMap(([childKey, child]) =>
      encodeFormPairs(`${key}[${childKey}]`, child),
    );
  }

  if (isFormPrimitive(value)) {
    return [`${encodeFormComponent(key)}=${encodeFormComponent(String(value))}`];
  }

  // undefined and functions vanish, as with qs.
  return [];
}

export default encodeFormPairs;
