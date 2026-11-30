import sendRequest from "../sendRequest";

describe("sendRequest", () => {
  const URL_TO_CALL = "https://videomail.example/api/videomail/";
  const TIMEOUT_MS = 1000;
  const REQUEST = {
    method: "post",
    url: URL_TO_CALL,
    init: { headers: { "Content-Type": "application/json" }, body: "{}" },
    timeoutMs: TIMEOUT_MS,
  };

  const fetchStub = vi.fn<typeof fetch>();

  function reply(body: BodyInit | null, init?: ResponseInit) {
    fetchStub.mockResolvedValueOnce(new Response(body, init));
  }

  beforeEach(() => {
    vi.stubGlobal("fetch", fetchStub);
  });

  afterEach(() => {
    fetchStub.mockReset();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  describe("requests", () => {
    it("hands headers and body to fetch, with the method in capitals", async () => {
      reply(null, { status: 204 });

      await sendRequest(REQUEST);

      expect(fetchStub).toHaveBeenCalledWith(
        URL_TO_CALL,
        expect.objectContaining({ ...REQUEST.init, method: "POST" }),
      );
    });
  });

  describe("replies", () => {
    it("resolves with the fields superagent's response had", async () => {
      reply('{"videomail":{"key":"k1"}}', {
        status: 201,
        statusText: "Created",
        headers: { "Content-Type": "application/json; charset=utf-8" },
      });

      await expect(sendRequest(REQUEST)).resolves.toMatchObject({
        status: 201,
        statusCode: 201,
        statusText: "Created",
        ok: true,
        type: "application/json",
        headers: { "content-type": "application/json; charset=utf-8" },
        text: '{"videomail":{"key":"k1"}}',
        body: { videomail: { key: "k1" } },
      });
    });

    it("keeps HTML replies as text, with a null body", async () => {
      reply("<h1>Thanks!</h1>", { headers: { "Content-Type": "text/html" } });

      await expect(sendRequest(REQUEST)).resolves.toMatchObject({
        type: "text/html",
        text: "<h1>Thanks!</h1>",
        body: null,
      });
    });

    it("decodes replies in their declared charset, like XHR did", async () => {
      // "café" in ISO-8859-1, where é is a single byte.
      reply(new Uint8Array([0x63, 0x61, 0x66, 0xe9]), {
        headers: { "Content-Type": "text/plain; charset=iso-8859-1" },
      });

      await expect(sendRequest(REQUEST)).resolves.toMatchObject({ text: "café" });
    });

    it("parses form replies like superagent, keeping plus signs", async () => {
      reply("a=1&b=two%20words&c=x+y&d", {
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
      });

      await expect(sendRequest(REQUEST)).resolves.toMatchObject({
        body: { a: "1", b: "two words", c: "x+y", d: "" },
      });
    });

    it("always lists content-type, as null when the server sent none", async () => {
      reply(null, { status: 204 });

      await expect(sendRequest(REQUEST)).resolves.toMatchObject({
        type: "",
        headers: { "content-type": null },
      });
    });
  });

  describe("failures", () => {
    it("rejects other statuses and keeps the server's reply for its error details", async () => {
      reply('{"error":{"message":"Not found"}}', {
        status: 404,
        statusText: "Not Found",
        headers: { "Content-Type": "application/json" },
      });

      await expect(sendRequest(REQUEST)).rejects.toMatchObject({
        message: "Not Found",
        status: 404,
        response: { body: { error: { message: "Not found" } } },
      });
    });

    it("falls back to the reply text when HTTP/2 leaves the status text empty", async () => {
      reply("Internal oops", { status: 500, statusText: "" });

      await expect(sendRequest(REQUEST)).rejects.toMatchObject({
        message: "Internal oops",
        status: 500,
      });
    });

    it("rejects broken JSON with superagent's parse error, even for error statuses", async () => {
      reply('{"broken":', {
        status: 500,
        headers: { "Content-Type": "application/json" },
      });

      await expect(sendRequest(REQUEST)).rejects.toMatchObject({
        message: "Parser is unable to parse the response",
        parse: true,
        status: 500,
        rawResponse: '{"broken":',
      });
    });

    it("times out with superagent's timeout error, never an AbortError", async () => {
      vi.useFakeTimers();
      fetchStub.mockImplementationOnce(
        (_url, init) =>
          new Promise((_resolve, reject) => {
            init?.signal?.addEventListener("abort", () => {
              reject(new DOMException("The operation was aborted.", "AbortError"));
            });
          }),
      );

      // Caught right away, so the rejection never counts as unhandled.
      const outcome = sendRequest(REQUEST).catch((error: unknown) => error);
      await vi.advanceTimersByTimeAsync(TIMEOUT_MS);

      expect(await outcome).toMatchObject({
        name: "Error",
        message: `Timeout of ${TIMEOUT_MS}ms exceeded`,
        code: "ECONNABORTED",
        timeout: TIMEOUT_MS,
      });
    });

    it("rejects with superagent's message when no reply arrives, keeping the cause", async () => {
      const cause = new TypeError("Failed to fetch");
      fetchStub.mockRejectedValueOnce(cause);

      await expect(sendRequest(REQUEST)).rejects.toMatchObject({
        message: expect.stringContaining("Request has been terminated"),
        crossDomain: true,
        method: "post",
        url: URL_TO_CALL,
        cause,
      });
    });
  });
});
