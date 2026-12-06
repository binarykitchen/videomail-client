import mergeWithDefaultOptions from "../../../../util/options/mergeWithDefaultOptions";
import { FormMethod } from "../../FormMethod";
import sendToApi from "../sendToApi";

describe("sendToApi", () => {
  const fetchStub = vi.fn<typeof fetch>();

  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal("fetch", fetchStub);
  });

  afterEach(() => {
    fetchStub.mockReset();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("gives a slow write the submission timeout, not the connection's", async () => {
    const options = mergeWithDefaultOptions({ reportErrors: false });
    // A server that never answers, until the client gives up and aborts.
    fetchStub.mockImplementationOnce(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => {
            reject(new DOMException("The operation was aborted.", "AbortError"));
          });
        }),
    );

    // Caught right away, so the rejection never counts as unhandled.
    const outcome = sendToApi(
      FormMethod.POST,
      "https://videomail.example/api/videomail/",
      {},
      options,
    ).catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(options.timeouts.submission);

    expect(await outcome).toMatchObject({ timeout: options.timeouts.submission });
  });
});
