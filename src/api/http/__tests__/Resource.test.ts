import Constants from "../../../constants";
import CollectLogger from "../../../util/CollectLogger";
import VideomailError from "../../../util/error/VideomailError";
import mergeWithDefaultOptions from "../../../util/options/mergeWithDefaultOptions";
import Resource from "../Resource";

/*
 * The global test setup stubs Resource.prototype.reportError. Fresh modules give
 * this file a Resource of its own, so its reports really get built and sent.
 */
vi.hoisted(() => {
  vi.resetModules();
});

// Stands in for the browser's fetch. Every call gets a fresh, empty JSON reply.
const fetchStub = vi.fn<typeof fetch>(() => Promise.resolve(Response.json({})));

// The latest request's body, exactly as it went over the wire.
function getSentText() {
  const body = fetchStub.mock.lastCall?.[1]?.body;
  return typeof body === "string" ? body : "";
}

function getSentBody() {
  return JSON.parse(getSentText()) as unknown;
}

const ORIGINAL_LOCATION = window.location.href;

function createReportFixture() {
  const options = mergeWithDefaultOptions({ reportErrors: false });
  const resource = new Resource(options);
  const error = new VideomailError("Recording failed", options);

  return { resource, options, error };
}

describe("Resource class", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal("fetch", fetchStub);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    window.history.replaceState(null, "", ORIGINAL_LOCATION);
  });

  it("constructor with default options can be instantiated", () => {
    expect(() => {
      const defaultOptions = mergeWithDefaultOptions();
      new Resource(defaultOptions);
    }).not.toThrow();
  });

  it("does not read host cookies while constructing errors", () => {
    const readCookies = vi
      .spyOn(document, "cookie", "get")
      .mockReturnValue("session=synthetic-session-secret");

    new VideomailError("Example error", mergeWithDefaultOptions());

    expect(readCookies).not.toHaveBeenCalled();
  });

  it("removes synthetic secrets from the outgoing report", async () => {
    window.history.replaceState(
      null,
      "",
      "/record?token=page-token-secret#page-fragment-secret",
    );
    const { resource, error } = createReportFixture();
    const secrets = [
      "page-token-secret",
      "page-fragment-secret",
      "cookie-secret",
      "authorization-secret",
      "password-secret",
      "csrf-secret",
      "nested-token-secret",
      "subject-secret",
      "body-secret",
      "private-signer@example.com",
      "url-user-secret",
      "url-password-secret",
      "url-query-secret",
      "url-fragment-secret",
      "log-token-secret",
      "log-body-secret",
    ];

    error.cause = {
      headers: {
        Cookie: "session=cookie-secret",
        Authorization: "Bearer authorization-secret",
      },
      payload: {
        password: "password-secret",
        csrf_token: "csrf-secret",
        subject: "subject-secret",
        body: "body-secret",
        from: "private-signer@example.com",
        nested: [{ accessToken: "nested-token-secret" }],
      },
      url: "https://url-user-secret:url-password-secret@example.com/api?token=url-query-secret#url-fragment-secret",
    };
    error.err = new Error(
      "Request failed at https://example.com/api?token=url-query-secret",
      {
        cause: { password: "password-secret", access_token: "nested-token-secret" },
      },
    );
    error.logLines = [
      "[debug] Received { token: 'log-token-secret', body: 'log-body-secret', frames: 18 }",
      '[debug] {"Authorization":"Bearer authorization-secret","from":"private-signer@example.com"}',
    ];

    await resource.reportError(error);

    const outgoing = getSentText();

    expect(secrets.filter((secret) => outgoing.includes(secret))).toEqual([]);
  });

  it("preserves structured constructor evidence in the outgoing server report", async () => {
    const { resource, error } = createReportFixture();
    error.cause = {
      transportStage: "constructor",
      transportPhase: "initial",
      mediaTransmissionStarted: false,
      webSocketDiagnostic: {
        version: 4,
        constructor: { name: "WrappedSocket", arity: 2, nativeLike: false },
        endpoint: "wss://example.test/ws",
        probeBase: "SyntaxError:The provided URL is invalid.",
      },
    };

    await resource.reportError(error);

    expect(getSentBody()).toEqual(expect.objectContaining({ cause: error.cause }));
  });

  it.each([
    "sessionToken",
    "X-CSRF-Token",
    "X-XSRF-Token",
    "X-API-Key",
    "Proxy-Authorization",
    "Set-Cookie",
    "client_secret",
    "email",
  ])("redacts the private field %s in nested data and logs", async (field) => {
    const { resource, error } = createReportFixture();
    error.cause = { payload: { [field]: "synthetic-private-value", frames: 18 } };
    error.logLines = [`[debug] { '${field}': 'synthetic-private-value', frames: 18 }`];

    await resource.reportError(error);

    expect(getSentBody()).toEqual(
      expect.objectContaining({
        cause: { payload: { [field]: "[redacted]", frames: 18 } },
        logLines: [`[debug] { '${field}': [redacted], frames: 18 }`],
      }),
    );
  });

  it("keeps the page origin and path and strips secrets from relative request URLs", async () => {
    window.history.replaceState(null, "", "/record?token=page-secret#fragment-secret");
    const { resource, error } = createReportFixture();
    error.cause = { url: "/api/videomail?key=request-secret#request-fragment" };

    await resource.reportError(error);

    expect(getSentBody()).toEqual(
      expect.objectContaining({
        location: `${window.location.origin}/record`,
        cause: { url: `${window.location.origin}/api/videomail` },
      }),
    );
  });

  it("filters debug lines collected when verbose output is disabled", async () => {
    const { resource, options, error } = createReportFixture();
    const logger = new CollectLogger({ ...options, verbose: false });
    logger.debug(
      "payload: { body: 'private message', from: 'signer@example.com', frames: 18 }",
    );
    error.logLines = logger.getLines();

    await resource.reportError(error);

    expect(getSentBody()).toEqual(
      expect.objectContaining({
        logLines: ["[debug] payload: { body: [redacted], from: [redacted], frames: 18 }"],
      }),
    );
  });

  it("keeps structured server response bodies for diagnosis", async () => {
    const { resource, error } = createReportFixture();
    error.cause = {
      response: {
        body: { code: "ENCODING_FAILED", message: "Encoder unavailable", frames: 18 },
      },
    };

    await resource.reportError(error);

    expect(getSentBody()).toEqual(
      expect.objectContaining({
        cause: {
          response: {
            body: { code: "ENCODING_FAILED", message: "Encoder unavailable", frames: 18 },
          },
        },
      }),
    );
  });

  it("preserves device labels, device IDs, constraints and useful payload fields", async () => {
    const device = {
      deviceId: "camera-device-id",
      groupId: "camera-group-id",
      kind: "videoinput",
      label: "Logitech BRIO",
    };
    const supportedConstraints = { width: true, height: true, deviceId: true };
    vi.stubGlobal("navigator", {
      userAgent: navigator.userAgent,
      mediaDevices: {
        getSupportedConstraints: vi.fn(() => supportedConstraints),
        enumerateDevices: vi.fn().mockResolvedValue([{ toJSON: () => device }]),
      },
    });
    const { resource, error } = createReportFixture();
    error.usedConstraints = {
      video: { deviceId: { exact: device.deviceId }, width: 400 },
    };
    error.cause = { payload: { frames: 18, width: 400, height: 300 }, status: 503 };
    error.logLines = ["[debug] Captured 18 frames with Logitech BRIO"];
    error.stack =
      "Error: Recording failed\n    at record (https://example.com/client.js?token=secret:12:4)";

    await resource.reportError(error);

    expect(getSentBody()).toEqual(
      expect.objectContaining({
        browser: error.browser,
        os: error.os,
        screen: error.screen,
        cause: { payload: { frames: 18, width: 400, height: 300 }, status: 503 },
        logLines: error.logLines,
        supportedConstraints,
        usedConstraints: error.usedConstraints,
        enumerateDevices: [device],
        stack:
          "Error: Recording failed\n    at record (https://example.com/client.js:12:4)",
      }),
    );
  });

  it("does not mutate the original error or locally collected logs", async () => {
    const { resource, error } = createReportFixture();
    const cause = { token: "local-token", payload: { body: "Local message" } };
    const logLines = ["[debug] token=local-token"];
    error.cause = cause;
    error.logLines = logLines;

    await resource.reportError(error);

    expect({ cause: error.cause, logLines: error.logLines }).toEqual({
      cause: { token: "local-token", payload: { body: "Local message" } },
      logLines: ["[debug] token=local-token"],
    });
  });

  it("reports errors even when media-device enumeration is denied", async () => {
    vi.stubGlobal("navigator", {
      userAgent: navigator.userAgent,
      mediaDevices: {
        getSupportedConstraints: vi.fn(() => ({ width: true })),
        enumerateDevices: vi.fn().mockRejectedValue(new Error("Permission denied")),
      },
    });
    const { resource, error } = createReportFixture();

    await resource.reportError(error);

    expect(getSentBody()).toEqual(
      expect.objectContaining({ message: "Recording failed" }),
    );
  });

  it("reports secure-context and media capture API availability", async () => {
    vi.stubGlobal("isSecureContext", false);
    vi.stubGlobal("navigator", { userAgent: navigator.userAgent });
    const { resource, error } = createReportFixture();

    await resource.reportError(error);

    expect(getSentBody()).toEqual(
      expect.objectContaining({
        diagnostics: [
          "secureContext=false",
          "mediaDevices=undefined",
          "getUserMedia=undefined",
        ],
      }),
    );
  });

  it("handles circular nested error data without dropping the report", async () => {
    const { resource, error } = createReportFixture();
    const cause: { status: number; self?: unknown } = { status: 503 };
    cause.self = cause;
    error.cause = cause;

    await resource.reportError(error);

    expect(getSentBody()).toEqual(
      expect.objectContaining({ cause: { status: 503, self: "[Circular]" } }),
    );
  });

  it("keeps using the configured client-error endpoint", async () => {
    const { resource, options, error } = createReportFixture();

    await resource.reportError(error);

    expect(fetchStub).toHaveBeenCalledWith(
      `${options.apiUrl}/client-error/?${Constants.WHITELIST_KEY_LABEL}=${options.whitelistKey}`,
      expect.objectContaining({ method: "POST", credentials: "include" }),
    );
  });

  it("rejects an update without a videomail key", async () => {
    const defaultOptions = mergeWithDefaultOptions({ reportErrors: false });
    const resource = new Resource(defaultOptions);

    await expect(resource.put({})).rejects.toThrow(
      "A videomail key is required when updating a videomail.",
    );
  });

  it("stores the recording page without its query string or fragment", async () => {
    window.history.replaceState(
      null,
      "",
      "/contact?email=signer@example.com#access_token=page-secret",
    );
    const { resource } = createReportFixture();

    await resource.post({});

    expect(getSentBody()).toEqual(
      expect.objectContaining({ recordLocation: `${window.location.origin}/contact` }),
    );
  });

  it("fills empty fields from the configured defaults but keeps entered ones", async () => {
    const options = mergeWithDefaultOptions({
      reportErrors: false,
      defaults: { from: "default@example.com", subject: "Default subject" },
    });
    const resource = new Resource(options);

    await resource.post({ subject: "Entered subject" });

    expect(getSentBody()).toEqual(
      expect.objectContaining({
        from: "default@example.com",
        subject: "Entered subject",
      }),
    );
  });

  it("reads with the whitelist key and cookies without sending a content type", async () => {
    const { resource, options } = createReportFixture();

    await resource.getByKey("k1");

    expect(fetchStub).toHaveBeenCalledWith(
      `${options.apiUrl}/videomail/key/k1/snapshot`,
      expect.objectContaining({
        method: "GET",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "Timezone-Id": expect.any(String),
          [Constants.WHITELIST_KEY_LABEL]: options.whitelistKey,
        },
      }),
    );
  });

  it("turns the server's JSON error reply into the error users see", async () => {
    const { resource } = createReportFixture();
    const serverError = { message: "No matching videomail found", code: "NOT_FOUND" };
    fetchStub.mockResolvedValueOnce(
      Response.json({ error: { ...serverError, status: 404 } }, { status: 404 }),
    );

    await expect(resource.getByKey("missing")).rejects.toMatchObject({
      ...serverError,
      status: 404,
    });
  });
});
