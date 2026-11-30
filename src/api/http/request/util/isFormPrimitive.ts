const PRIMITIVE_TYPES = new Set(["string", "number", "boolean", "bigint", "symbol"]);

function isFormPrimitive(
  value: unknown,
): value is string | number | boolean | bigint | symbol {
  return PRIMITIVE_TYPES.has(typeof value);
}

export default isFormPrimitive;
