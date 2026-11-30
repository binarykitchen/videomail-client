import getSocketUrl from "../getSocketUrl";

describe("getSocketUrl", () => {
  const SOCKET_URL = "wss://videomail.example/socket?version=2";
  const WHITELIST_KEY = "my key&more";

  it("adds the encoded whitelist key and keeps existing query parameters", () => {
    expect(getSocketUrl({ socketUrl: SOCKET_URL, whitelistKey: WHITELIST_KEY })).toBe(
      "wss://videomail.example/socket?version=2&x-videomail-whitelist-key=my+key%26more",
    );
  });

  it("throws for an invalid socket URL, before any socket gets opened", () => {
    // Asserts the message: under vmThreads the TypeError comes from another realm.
    expect(() =>
      getSocketUrl({ socketUrl: "not a url", whitelistKey: WHITELIST_KEY }),
    ).toThrow("Invalid URL");
  });
});
