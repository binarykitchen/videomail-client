# videomail-client ✉

[![Test Runner for videomail-client][ci-badge]][ci-workflow]

[![npm][npm-image]][npm-url] [![downloads][downloads-image]][downloads-url] [![Netlify Status][netlify-image]][netlify-url]

[ci-badge]: https://github.com/binarykitchen/videomail-client/actions/workflows/ci.yml/badge.svg
[ci-workflow]: https://github.com/binarykitchen/videomail-client/actions/workflows/ci.yml
[npm-image]: https://img.shields.io/npm/v/videomail-client.svg?style=flat
[npm-url]: https://npmjs.org/package/videomail-client
[downloads-image]: https://img.shields.io/npm/dm/videomail-client.svg?style=flat
[downloads-url]: https://npmjs.org/package/videomail-client
[netlify-image]: https://api.netlify.com/api/v1/badges/3c9df5b4-8b85-4081-950a-d5df2dbd9926/deploy-status
[netlify-url]: https://app.netlify.com/sites/videomail-client/deploys

Bring Sign Language to your contact forms. ✉

Record webcam videos without browser plugins:

- Capture frames with `navigator.mediaDevices.getUserMedia()`.
- Stream them to Videomail over WebSocket.
- Get an encoded video back.

Made for Deaf users, and for hearing users learning Sign Language. The package includes ESM, CommonJS, UMD, and TypeScript declaration builds.

- [Live demo](#live-demo)
- [Storybook examples](#storybook-examples)
- [Installation](#installation)
- [Options](#options)
- [Audio](#audio)
- [API](#api)
- [Stored videomail data](#stored-videomail-data)
- [Form submissions](#form-submissions)
- [Privacy and error reporting](#privacy-and-error-reporting)
- [Whitelist](#whitelist)
- [Browser compatibility](#browser-compatibility)
- [Add-ons](#add-ons)
- [Notes](#notes)

## Live Demo

Try it at [videomail-client.netlify.app](https://videomail-client.netlify.app).

### Real-world usage

Try the full experience at [videomail.io](https://videomail.io).

You can also find it on:

- [https://wfdeaf.org/contact](https://wfdeaf.org/contact)
- [https://www.deaf.org.nz/contact](https://www.deaf.org.nz/contact)
- And other sites using the package or its WordPress integration.

## Storybook examples

To try the examples locally:

1. `npm install`
2. `npm run storybook`

Storybook starts an HTTPS development server at `https://localhost:8443` using the certificates in `etc/ssl-certs`.

Under **Record → Camera recovery**, try the paused notice on a bright preview, a frozen camera that recovers automatically, and a failed restart you can retry. These stories use a simulated camera and server, so they don't need camera access. Stopping plays a bundled sample instead of sending a video.

## Installation

```sh
npm install videomail-client
```

```ts
import { VideomailClient } from "videomail-client";

const videomailClient = new VideomailClient({
  whitelistKey: "your-whitelist-key",
});
```

### Sites that disallow inline styles

The default import adds a `<style>` element. If your Content Security Policy (CSP) disallows inline styles, use the same client API without that injection:

```ts
import { VideomailClient } from "videomail-client/no-inline-styles";
import "videomail-client/style.css";
```

Configure your bundler to emit the stylesheet as a separate file, or serve it yourself with a `<link rel="stylesheet">`. Serve the CSS from a source allowed by your policy, such as your own origin with `style-src 'self'`. Use `videomail-client/no-inline-styles` for every runtime import in the page; the default import still injects CSS.

## Options

You can pass options to the `VideomailClient` constructor. See the annotated defaults in [src/options.ts](https://github.com/binarykitchen/videomail-client/blob/master/src/options.ts).

The defaults suit most integrations. Set `whitelistKey` when deploying on your own site; see [Whitelist](#whitelist).

Every button label and notice lives under `text`, so you can translate them or change their wording, for example to say "camera" instead of "webcam" in an app. 🌐 Error messages are in English only.

With both `video.width` and `video.height` set and `video.stretch` disabled, the recorder reserves one responsive frame for front/back cameras and recorded previews.

On desktop, `width: 400` and `height: 300` reserve a 400×300 frame; smaller screens scale it proportionally. Both video elements fill that frame's height, with the whole picture fitted inside rather than cropped.

On mobile, set `video.facingModeButton` to `true` to show the two-arrow camera-switch button once the camera is ready. Mobile includes iPads, even when they ask for desktop sites and their user agent says Mac, as iPad Safari and app web views do by default. It hides during the countdown and while recording, as a new camera mid-take would freeze frames. Paused takes can switch.

Before each take, `video.countdown` counts down from 3 by default. The numbers morph into each other over a frosted camera picture, and a ring ripples out with each one, so the beat is easy to see. The last number zaps out like an old TV switching off, while the camera blends back in. The take starts right at zero, and recordings never include these effects. With reduced motion turned on, the numbers simply swap. Restyle the numbers with `.countdown` and `.countdownDigit`, and the frost with `.countingDown` on the visuals element. ✨

**Record again** keeps the frame visible and releases the previous replay before opening the camera for the next take.

On iOS 27 WebKit, the fixed-frame live preview uses a canvas to avoid [a bug that paints the picture too small](https://bugs.webkit.org/show_bug.cgi?id=330932). The source video keeps playing, but only the canvas shows the picture. After switching cameras or returning to the foreground, the canvas waits for drawable frames instead of showing the undersized native picture. iOS apps, Chrome and in-app browsers use the canvas too, because their WebViews report a frozen iOS 18.7 version instead of the real one. iPads with a Mac user agent use it when their WebKit supports Safari 27 features. Older iOS versions still use the video element for preview. The workaround does not change what the recorder captures or how the replay is displayed.

Host styles should not replace their height with `auto` or impose a separate replay height limit.

Camera constraints use these dimensions as ideals. Captured frames use the camera's actual dimensions, capped proportionally to the configured width and height. Without either, frames stay within 640 pixels wide, the width browsers pick by default. The page layout and the preview's size on screen never change what gets captured, so a wide form doesn't upload bigger frames. 📏

Frames keep the size they got when the take started. If the camera picture changes shape mid-take, for example on a phone that gets turned, it fits inside with black bars instead of getting squeezed.

On servers that report a recording byte budget, the recorder warns when space is nearly full and stops in time to make a preview. Set `text.recordingLimitNear` to translate the warning. The configured time limit still applies.

The examples in [src/stories](https://github.com/binarykitchen/videomail-client/tree/master/src/stories) show common configurations.

## Audio

Recording timing includes WebSocket backpressure waits, during which audio continues, but excludes explicit pauses. This keeps playback at the measured capture speed rather than speeding up slower recordings.

See [docs/AUDIO.md](docs/AUDIO.md) for details on audio recording options and requirements.

## API

- [`new VideomailClient()`](#new-videomailclientoptions)
- [`videomailClient.on()`](#videomailclienton)
- [`videomailClient.show()`](#videomailclientshow)
- [`videomailClient.hide()`](#videomailclienthide)
- [`videomailClient.record()`](#videomailclientrecord)
- [`videomailClient.pause()`](#videomailclientpause)
- [`videomailClient.recoverConnection()`](#videomailclientrecoverconnection)
- [`videomailClient.recoverCamera()`](#videomailclientrecovercamera)
- [`videomailClient.replay()`](#videomailclientreplayvideomail-replayparentelementid)
- [`videomailClient.startOver()`](#videomailclientstartover)
- [`videomailClient.getByAlias()`](#videomailclientgetbyaliasalias)
- [`videomailClient.getByKey()`](#videomailclientgetbykeykey)
- [`videomailClient.getThreadByAlias()`](#videomailclientgetthreadbyaliasalias)
- [`videomailClient.getThreadByKey()`](#videomailclientgetthreadbykeykey)
- [`videomailClient.unload()`](#videomailclientunload)
- [`videomailClient.isDirty()`](#videomailclientisdirty)
- [`videomailClient.isRecording()`](#videomailclientisrecording)
- [`videomailClient.isBuilt()`](#videomailclientisbuilt)
- [`videomailClient.submit()`](#videomailclientsubmit)
- [`videomailClient.getLogLines()`](#videomailclientgetloglines)
- [`videomailClient.setLimitSeconds()`](#videomailclientsetlimitsecondslimitseconds)

### new VideomailClient([options])

The constructor accepts an optional [options](#options) object:

```ts
const videomailClient = new VideomailClient({
  whitelistKey: "my whitelist key",
});
```

### videomailClient.on()

Use `on()` to listen for events. It returns an unsubscribe function:

```ts
videomailClient.on("FORM_READY", () => {
  // The form is ready for recording.
});

videomailClient.on("SUBMITTED", ({ videomail, response }) => {
  // Handle the submitted video in your app.
});
```

If one of your listeners throws, the client logs it and carries on. Other listeners still run, and a recording in progress is never interrupted.

#### Supported events

Check them out at [src/types/events/index.ts](https://github.com/binarykitchen/videomail-client/blob/master/src/types/events/index.ts)

Some events include typed parameters exported by the package.

The client shows and reports errors by default, unexpected exceptions included. Listen for `ERROR` to add your own logging or recovery.

People sometimes take a while to answer the camera prompt, for example when a first launch on iOS asks for the camera and the microphone. After `timeouts.userMedia`, `WAITING_FOR_WEBCAM_PERMISSION` fires and a notice asks them to choose Allow, while the request keeps waiting. Only after two minutes without an answer does it fail.

Videomail errors extend the native `Error` class with details for troubleshooting.

A take that has started streaming can't be resumed, so any connection problem stops it. When the Videomail server rejects a take, the `ERROR` explains the server's own reason. When the connection drops instead, the error says "Recording interrupted", and its `cause.socket` holds the close code and reason for troubleshooting 🔌

If the connection dropped while people were away, for example in another app or with the screen locked, the explanation asks them to stay on screen next time. Then `cause.lostToBackground` is `true`, and `cause.backgroundMs` tells how long the page was in the background during that take.

### videomailClient.show()

Shows the recording form and returns its container element.

Set `selectors.containerId` in the [options](#options) to use an existing element on your page. Otherwise, the client creates a new `div` with the class `videomail`, and you add the returned element to the page yourself.

### videomailClient.hide()

Hides the UI without unloading it.

### videomailClient.record()

Starts recording without requiring the user to press the record button.

### videomailClient.pause()

Pauses a recording or countdown without losing it. Closes unused WebSockets before the operating system suspends them, while leaving idle cameras and unsent previews alone.

For native apps, call `recoverConnection()` when the app returns to the foreground, then `recoverCamera()` if the user has already enabled the camera.

### videomailClient.recoverConnection()

Reconnects unused transport without requesting camera permission, resetting the form or starting a take. Call it when a native app foregrounds or its network connection returns. It returns immediately; `CONNECTING` and `CONNECTED` report connection progress.

When an idle connection drops by itself, for example on flaky mobile data, `DISCONNECTED` fires and the client reconnects right away. A take requested meanwhile, with Record or `record()`, starts once the server is ready again. If connecting fails for good, or the app goes to the background first, `RECORDING_CANCELLED` fires instead and Record waits for the connection again. A take never starts on its own later.

It heals "Unable to connect to the server", too. That notice doesn't lock the form, and the client reconnects by itself once the browser is back online or the page becomes visible again. A first connection gets two more tries before the notice shows up. 🔁

### videomailClient.recoverCamera()

Returns a `Promise<boolean>`: `true` if camera recovery succeeds.

- Restarts playback for live tracks.
- Releases the old capture session before requesting a replacement for ended or muted tracks.
- Shares pending recovery across duplicate calls.
- Returns `false` without changes if the client is unbuilt, has an unsent preview, is encoding, or is submitting.

Recovery keeps frame dimensions, frame/sample counts, and the audio sample rate. It does **not** resume recording or a countdown on its own. The user chooses Resume, which waits for recovery before sending more frames or restarting a paused countdown.

Paused countdowns show an enabled Resume button, including before the first frame. Resume continues from the remaining number after camera recovery; `COUNTDOWN` fires again when it continues.

The same pause/resume keyboard action works during a countdown. Returning to the foreground alone never starts capture.

To enable a preview from a user gesture, set `loadUserMediaOnRecord: true`, wait for `SERVER_READY`, then call `recoverCamera()` directly from an Enable camera button's click handler. Initial activation prepares the recording loop without starting a take; the user can choose Record afterward.

Automatic visibility recovery leaves an unstarted lazy camera alone. Native lifecycle handlers should also wait until the user has enabled it.

With automatic pause enabled, hiding the page pauses recording and closes unused transport. Returning to it recovers transport and, after camera activation, the camera. Native apps should call `pause()` when backgrounded and `recoverConnection()` when foregrounded, followed by `recoverCamera()` only after the user has enabled it. Wire these into your app's lifecycle; no Capacitor dependency is needed. Use recovery, not `startOver()`, to keep a paused take.

Recovery events:

- `CAMERA_RECOVERING`: recovery has started.
- `USER_MEDIA_READY` with `recovering: true`: the replacement stream is ready.
- `CAMERA_RECOVERY_FAILED` with an `err`: access, playback, audio setup, or the recovery deadline failed, or the camera picture stayed missing for three seconds.

The default failure notice keeps the take. Users can retry Resume or stop to keep what they recorded. Stop, reset, unload, and submission cancel pending recovery. Streams that arrive after cancellation are stopped.

On iPhones and iPads, a visible camera preview with no new frames from a live, unmuted video track for three seconds triggers one automatic restart. If the camera interrupted a running take in the foreground, recording continues on that same take once the replacement camera is ready. Manual pauses and automatic pauses when going into the background still require Resume.

A second stall before stable playback shows the retryable failure notice instead of repeatedly reopening the camera. Three consecutive checks with new frames, about one second apart, re-arm the automatic restart for another interruption. An explicit recovery also allows another attempt.

Captured frames can come back without a picture, too. Since iOS 26, a screenshot opens a full-screen preview over the app, and iOS 27 can lose the recorder's canvas meanwhile. Such a frame is dropped and the next one gets a fresh canvas, which usually brings the picture straight back, so the same take carries on. If the picture stays missing for three seconds, the take pauses with the retryable failure notice rather than recording nothing.

Background and offscreen previews are not treated as frozen. Camera initialisation waits for actual playback and does not reload an attached live stream.

A camera gets 20 seconds to show its first picture once access is granted, counted while the page is visible. Coming back to the page tries playback again, with fresh time. A camera that still shows nothing gets released, and an `ERROR` says "Camera did not start" instead of leaving people on "Loading webcam …". During recovery, that's a `CAMERA_RECOVERY_FAILED` people can retry.

From the countdown until the preview arrives, pauses included, the client asks the browser to keep the screen awake with the [Screen Wake Lock API](https://developer.mozilla.org/docs/Web/API/Screen_Wake_Lock_API). Signers keep their hands busy, and a phone that locks itself would pause the take. Browsers only grant the first lock to a tap, such as Record, and iOS supports it from 18.4. Native apps on older iOS can keep the screen on themselves between `COUNTDOWN` and `PREVIEW`. 🔆

Recovery cannot reconnect a lost recording WebSocket or keep a take after the app process ends. iOS suspends apps soon after they go to the background, and their socket often closes with it, which loses the take. For a short reminder while recording is paused, set `text.pausedHint` to `"Stay here to keep your recording."` in your app.

The Storybook examples simulate camera interruptions but not the iOS screenshot editor. On a physical iPhone, take a screenshot mid-recording, then check that the picture moves, no error shows and the same take continues on return. Try it twice, saving the screenshot once and deleting it once. Also test leaving the app: a take paused in the background should stay paused until you choose Resume.

### videomailClient.replay(videomail[, replayParentElementId])

Adds a video player for the supplied videomail.

If `replayParentElementId` is supplied, the player is inserted into that element. Otherwise, the client uses or creates a replay container within the configured container.

If the parent already has a video element like this:

```html
<video class="replay"></video>
```

The client reuses it. No extra element needed.

Replay elements default to `crossorigin="anonymous"` before video sources are assigned, including previews without captions. An explicit CORS mode on an existing element is preserved; the server must allow the embedding origin.

### videomailClient.startOver()

Resets the client and returns it to the ready state so the same instance can record another videomail.

### videomailClient.getByAlias(alias)

Returns a videomail asynchronously for the given alias. Find the alias in:

1. The `videomail_alias` field sent to your server.
2. The `SUBMITTED` event data.

### videomailClient.getByKey(key)

Returns a videomail asynchronously for its unique key.

### videomailClient.getThreadByAlias(alias)

Returns the videomail thread containing the given alias.

### videomailClient.getThreadByKey(key)

Returns the videomail thread containing the given key.

### videomailClient.unload()

Stops the webcam, closes the active WebSocket connection, and removes all internal event listeners.

### videomailClient.isDirty()

Returns `true` when a recorded video has not been submitted: from the moment a take starts recording, through pauses and encoding, until its preview is sent. Use it to warn users before they leave an unsent recording, in `beforeunload` or in your app's own navigation:

```ts
window.addEventListener("beforeunload", (event) => {
  if (videomailClient.isDirty()) {
    // Ask the browser to confirm before the page goes away.
    event.preventDefault();
  }
});
```

With `enableAutoUnload` (the default), the client releases the camera only once the page is really leaving (`pagehide`). If the user decides to stay, the take is still there. 🛟

### videomailClient.isRecording()

Returns `true` while a video is being recorded, including while a slow upload catches up.

### videomailClient.isBuilt()

Returns `true` after the client UI has been built and before it is unloaded.

### videomailClient.submit()

Submits the form after client validation succeeds.

With `enableAutoValidation: false`, no client validation event is needed. Your app must validate the form first. This helps when your app provides its own submit button.

### videomailClient.getLogLines()

Returns recent log lines if your logger collects them.

### videomailClient.setLimitSeconds(limitSeconds)

Changes the time limit for further recording.

## Stored videomail data

The `SUBMITTED` event includes a `videomail` object. Its fields may evolve; check the exported `Videomail` type for the current shape.

It also includes `response`, the server's reply. The exported `VideomailResponse` has fetch's `status`, `statusText`, `ok` and `headers`. Use `response.headers.get(name)` to read a header.

For new recordings, `width` and `height` in the submitted data describe the captured canvas frames. They are not the viewport or resized preview dimensions. They stay available after the camera stops and are replaced when you record again.

Here's a shortened example:

```json
{
  "subject": "some subject",
  "from": "some@sender.com",
  "body": "A text body",
  "recordingStats": {
    "avgFps": 15.151515151515152,
    "wantedFps": 15,
    "avgInterval": 62.09090909090909,
    "wantedInterval": 66.66666666666667,
    "intervalSum": 683,
    "framesCount": 11,
    "videoType": "webm",
    "waitingTime": 192
  },
  "width": 320,
  "height": 240,
  "whitelistKey": "videomail-client-demo",
  "alias": "some-subject-183622500964",
  "dateCreated": 1541130589811,
  "url": "https://videomail.io/videomail/some-subject-183622500964",
  "key": "11e8-de52-55ac2630-b22b-71959562a989",
  "expiresAfter": 1541134189811,
  "expiresAfterIso": "2018-11-02T04:49:49.811Z",
  "expiresAfterServerPretty": "Nov 2, 2018, 5:49 PM",
  "siteName": "Videomail Client Example",
  "webm": "https://videomail.io/videomail/some-subject-183622500964/type/webm/",
  "poster": "https://videomail.io/videomail/some-subject-183622500964/poster/",
  "dateCreatedServerPretty": "Nov 2, 2018, 4:49 PM",
  "replyUrl": "https://videomail.io/reply/some-subject-183622500964",
  "sending": false,
  "versions": {
    "videomailClient": "15.7.14"
  }
}
```

You can also retrieve this data with `videomailClient.getByKey()`.

## Form Submissions

See [Form Submissions ✏️](./docs/FORM_SUBMISSIONS.md) to set up submissions, include metadata, and test your integration.

## Privacy and error reporting

Read about our privacy and error reporting practices in [Privacy and error reporting](./docs/PRIVACY_ERROR_REPORTING.md).

## Whitelist

The examples work locally without extra setup. Videomail allows these development origins:

- [https://localhost:8443](https://localhost:8443)
- `https://localhost`
- `https://localhost:443`

Other origins need their own whitelist entry.

For a deployed domain, request access at [videomail.io/whitelist](https://videomail.io/whitelist). You will receive a whitelist key for the approved origins.

## Browser compatibility

Recording needs a secure context (`https://` or localhost), plus:

- `navigator.mediaDevices.getUserMedia()`
- WebSocket
- Canvas
- AudioWorklet, if audio is enabled

All builds compile to Chrome 87, Edge 88, Firefox 78 and Safari 14 syntax. At runtime, the bundled error serialiser needs `Object.hasOwn`, which raises the floor to Chrome 93, Edge 93, Firefox 92 and Safari 15.4, on desktop and mobile. The ESM build leaves its dependencies to your bundler. Internet Explorer is not supported.

See [Can I Use: Media Capture from DOM Elements](https://caniuse.com/stream) and test the [live demo](#live-demo) in the browsers required by your integration.

## Add-ons

There is also a Videomail WordPress add-on: <https://wordpress.org/plugins/videomail-for-ninja-forms/>

It extends the Ninja Forms form builder with a webcam input and submission integration.

## Notes

### Changelog

No separate changelog. Check `git log` or the [commit history](https://github.com/binarykitchen/videomail-client/commits/master).

### Noise

Videomail in the wild:

- [LimpingChicken](http://limpingchicken.com/2017/06/29/michael-heuberger-ive-created-a-web-form-to-send-emails-in-sign-language/)

### Unfinished Metamorphosis (aka Development)

This is just the beginning. I will add a lot more over time.

There's still work to do on performance, audio, and test coverage. We improve things piece by piece, rather than chase perfection in one big rewrite.

### Credits

These people helped inspire the project:

- Heath Sadler (Designer)
- Stefan Weber (Designer)
- Zack Best (Jurist)
- Sonia Pivac (Designer)
- Dominic Tarr (Boat Builder)
- Daniel Ly (Developer)
- Nicholas Buchanan (No idea)
- Kelvin Wong (Gamer)
- Isaac Johnston (Consultant)

They all deserve lots of love in return. Thank you so much.

### Code quality

Stability and bug fixes come before big rewrites. The code keeps evolving with browser media APIs and the apps that use it.

### Final philosophy

Make Sign Language at home in email and web forms. That's what we're here for.
