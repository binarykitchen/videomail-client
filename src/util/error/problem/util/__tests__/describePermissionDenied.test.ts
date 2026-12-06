import describePermissionDenied from "../describePermissionDenied";

describe("describePermissionDenied fn", () => {
  it.each([
    {
      where: "in an app",
      isAppWebView: true,
      hint: "for this app in your device settings",
    },
    { where: "in a browser", isAppWebView: false, hint: "in your browser settings" },
  ])("points people $where to the right settings", ({ isAppWebView, hint }) => {
    expect(describePermissionDenied(isAppWebView).explanation).toContain(hint);
  });
});
