import createNetworkError from "../error/createNetworkError";
import createTimeoutError from "../error/createTimeoutError";
import type { RequestDetails } from "../types";
import readText from "./readText";

// Fetches and reads the reply within the timeout, even if it stalls after the headers.
async function fetchText({ method, url, init, timeoutMs }: RequestDetails) {
  const controller = new AbortController();

  // A plain timer instead of AbortSignal.timeout(), which older iPhones lack.
  const timer = window.setTimeout(() => {
    controller.abort();
  }, timeoutMs);

  try {
    const response = await fetch(url, {
      ...init,
      method: method.toUpperCase(),
      signal: controller.signal,
    });

    const text = await readText(response);

    return { response, text };
  } catch (exc) {
    // Our own abort means time ran out. Never let its AbortError escape, see
    // createTimeoutError() for why.
    throw controller.signal.aborted
      ? createTimeoutError(timeoutMs)
      : createNetworkError(method, url, exc);
  } finally {
    window.clearTimeout(timer);
  }
}

export default fetchText;
