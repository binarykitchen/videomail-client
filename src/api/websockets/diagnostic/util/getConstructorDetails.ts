import isRecord from "../../../../util/isRecord";

function getConstructorDetails() {
  const socketConstructor: unknown = globalThis.WebSocket;
  const available = typeof socketConstructor === "function";
  let name: string | undefined;
  let arity: number | undefined;
  let nativeLike = false;
  let prototypeLinked = false;

  if (available) {
    name = socketConstructor.name.slice(0, 80);
    arity = socketConstructor.length;
    nativeLike = Function.prototype.toString
      .call(socketConstructor)
      .includes("[native code]");

    /*
     * A Proxy around the real WebSocket fools the check above 🎭 It also keeps the name
     * "WebSocket" and arity 1, exactly what the reports of Dec 2026 showed.
     *
     * Its prototype comes from the real WebSocket though, and that one points back to the
     * real constructor, not to the Proxy. Only an untouched WebSocket links back to itself.
     */
    const prototype: unknown = socketConstructor.prototype;
    prototypeLinked = isRecord(prototype) && prototype.constructor === socketConstructor;
  }

  // Native-looking functions can still be proxies; do not treat this as bot evidence.
  return { available, name, arity, nativeLike, prototypeLinked };
}

export default getConstructorDetails;
