# Upgrading videomail-client

Run `npm ls videomail-client` to check which version your app uses.

## Unreleased: fetch response cleanup

The changes below are not in `16.18.0`. They remove public response fields, so they require a major release. No version number has been assigned yet.

The planned major release will be v17.0.0, which will remove the legacy response fields and require updates to `SUBMITTED` listeners as described above.

### Update `SUBMITTED` listeners

If you read HTTP status or headers from the `response` passed to your listener, update that code when you upgrade:

```ts
// In 16.18.0
const status = response.statusCode;
const contentType = response.header["content-type"];
const mediaType = response.type;
```

```ts
// After the cleanup
const status = response.status;
const contentType = response.headers.get("Content-Type");
const mediaType = contentType?.split(";", 1)[0]?.trim().toLowerCase() ?? "";
```

`headers` is now a native `Headers` object. Use `.get(name)` instead of `response.header` or `response.headers[name]`. Header names are case-insensitive, and `.get()` returns `null` if the header is absent. If you need a plain object for logging or storage, use `Object.fromEntries(response.headers)`.

The `Content-Type` header includes parameters such as `charset=utf-8`. The example above strips them if you only need the media type, such as `text/html`.

`response.body` and `response.text` are unchanged. They hold the parsed payload and decoded text, not a stream or methods like `response.json()`.

### Check custom error handlers

Failed submissions still emit `ERROR`, not `SUBMITTED`. Use `err?.status` for the HTTP status when one is available. If your listener inspects the underlying request error at `err?.err`, note these changes:

- **Invalid JSON or form data:** use the native `cause` instead of `original`. The underlying error keeps `status` but no longer carries `statusCode`, `parse` or `rawResponse`.
- **Timeouts:** check for the name `TimeoutError` instead of the old `ECONNABORTED` code or `ETIME` errno. The `timeout` value is still in milliseconds.
- **Network failures:** the browser error is still available as `cause`. The `crossDomain` flag is gone because fetch cannot tell a CORS block from an offline or dropped connection.

Videomail API reads still ask for JSON with `Accept`, but no longer send `Content-Type` on bodyless GET requests.

After upgrading, test a successful submission and a failed one. If your [form action](./FORM_SUBMISSIONS.md) returns HTML, check that the reply still displays.

## 16.18.0: native fetch

[16.18.0](https://www.npmjs.com/package/videomail-client/v/16.18.0) replaced Superagent with the browser's native `fetch`. The previous release, `16.17.1`, still used Superagent.

Version `16.18.0` kept `statusCode`, `header`, `type` and the plain-object `headers`. Listeners that read those fields do not need to change for this step. You can start using `status` on this version, but keep the old header access until the next major release.
