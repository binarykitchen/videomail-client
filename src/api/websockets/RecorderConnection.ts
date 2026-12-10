import { serializeError } from "serialize-error";

import type { VideomailCommand, VideomailCommandArgs } from "../../types/command";
import type { VideomailClientOptions } from "../../types/options";
import type { RecordingStats } from "../../types/RecordingStats";
import type { DespotEmitter } from "../../util/Despot";
import createError from "../../util/error/createError";
import getEventDetails from "../../util/error/getEventDetails";
import VideomailError from "../../util/error/VideomailError";
import getAutomationSignals from "../../util/getAutomationSignals";
import isChromatic from "../../util/isChromatic";
import isEvent from "../../util/isEvent";
import pretty from "../../util/string/pretty";
import summarize from "../../util/string/summarize";
import Timeout from "../../util/Timeout";
import parseServerCommand from "./command/parseServerCommand";
import getWebSocketDiagnostic from "./diagnostic/getWebSocketDiagnostic";
import getSocketUrl from "./getSocketUrl";
import RecorderStreamWriter, { PIPE_SYMBOL } from "./RecorderStreamWriter";
import SocketStream, { type SocketCloseDetails } from "./stream/SocketStream";
import encodeJson from "./stream/util/encodeJson";

type ConnectionFailureReason = "timeout" | "closed" | "error";
type RecorderOutgoingCommandArgs = VideomailCommandArgs | RecordingStats;

/*
 * A first connection that fails gets this many more tries before people see a notice.
 * One slow handshake on mobile data, or a server restarting for a deploy, shouldn't greet
 * them with an error. A server that never answers still has to end in one.
 */
const MAX_FIRST_CONNECTION_RETRIES = 2;

abstract class RecorderConnection extends RecorderStreamWriter {
  protected readonly connectionTimeout = new Timeout(() => {
    this.options.logger.debug("Recorder: connection timeout cleared");
  });

  protected userMediaLoaded?: boolean | undefined;

  protected userMediaLoading = false;

  protected unloaded?: boolean;

  protected connectionFailed = false;

  protected reconnectAttempts = 0;

  protected blocking = false;

  protected connectingStartedAt?: number | undefined;

  protected lastCloseEvent?: SocketCloseDetails | undefined;

  protected lastSocketError?: Record<string, unknown> | undefined;

  protected pingInterval?: number | undefined;

  // Unset until a socket opens, so the first connection gets its retries, see wantsRetry().
  protected connectionOpenedAt?: number | undefined;

  // Who waits for the connection in progress, retries included, see waitForConnection().
  private readonly connectCallbacks: (() => void)[] = [];

  /*
   * Set once this browser's WebSocket refused even valid URLs, see getWebSocketDiagnostic().
   * That won't change before a reload, so the recorder never tries again 🧱
   */
  private socketBlockedError?: VideomailError | undefined;

  /*
   * Record was asked for while the connection was down ⏳ The take starts once the server
   * is ready again, see RecorderCapture.recordIfRequested(), or lapses, see
   * cancelTakeRequest().
   */
  protected takeRequested = false;

  protected abstract executeCommand(command: VideomailCommand): void;
  public abstract isUserMediaLoaded(): boolean | undefined;
  public abstract validate(): boolean;

  protected constructor(options: VideomailClientOptions, emitter?: DespotEmitter) {
    super(options, emitter);
  }

  private canReconnectAfterStreamClose() {
    // Lazy-camera apps still need to recover an established, unused connection.
    return this.connected || this.reconnecting;
  }

  private shouldReportStreamClose() {
    return !this.connecting && !this.blocking;
  }

  private handleStreamClose(url2Connect: string) {
    const debugLine = summarize(`${PIPE_SYMBOL}Stream has closed:`, {
      connecting: this.connecting,
      connected: this.connected,
      userMediaLoaded: this.userMediaLoaded,
      blocking: this.blocking,
    });

    this.options.logger.debug(debugLine);

    const canReconnect = this.canReconnectAfterStreamClose();
    const wasConnected = this.connected;

    // A socket can close before it ever opened: that attempt stays pending until it fails or retries.
    this.dropConnection();
    this.stopPings();

    if (this.shouldIgnoreStreamClose()) {
      return;
    }

    if (this.mediaTransmissionStarted) {
      this.failInterruptedRecording();
    } else if (canReconnect) {
      // Before media starts, reconnecting cannot leave a gap in the take.
      this.pendingWrites.clear();
      this.streamBackpressured = false;
      this.resumeAfterDrain = false;
      this.reconnecting = true;
      this.announceLostConnection(wasConnected);
      this.initSocket();
    } else if (this.shouldReportStreamClose()) {
      const stream = this.stream;
      window.setTimeout(() => {
        if (this.stream === stream) {
          this.handleConnectionFailure({ url2Connect, cause: "closed" });
        }
      }, 0);
    }
  }

  private shouldIgnoreStreamClose() {
    return (
      this.recordingTransportFailed ||
      Boolean(this.unloaded) ||
      this.validate() ||
      (this.blocking && !this.mediaTransmissionStarted)
    );
  }

  /*
   * An established, idle connection dropped, e.g. on flaky mobile data 📶
   *
   * DISCONNECTED stopped firing in 2024, when closing started to reconnect instead. Hosts
   * and our own notice never heard of it since. Reconnecting still follows right after.
   */
  private announceLostConnection(wasConnected: boolean) {
    if (wasConnected) {
      this.emit("DISCONNECTED");
    }
  }

  /*
   * Runs the callback once the connection in progress opens, retries included 🔌
   *
   * A second caller used to be dropped while connecting. "Record again" during a reconnect
   * then never sent its "back" command, so its countdown never came.
   */
  private waitForConnection(cb?: () => void) {
    if (cb) {
      this.connectCallbacks.push(cb);
    }
  }

  private runConnectCallbacks() {
    // Taken out first, so a callback starting another connection waits for that one.
    const callbacks = this.connectCallbacks.splice(0);

    callbacks.forEach((callback) => {
      callback();
    });
  }

  // The connection won't open any more, so nobody may act on it later, e.g. record.
  protected forgetConnectCallbacks() {
    this.connectCallbacks.length = 0;
  }

  /*
   * A take asked for while the connection was down won't start any more 🚫
   *
   * Starting it whenever a connection comes back, maybe minutes later, would surprise
   * people. Waiting forever left Record disabled for good after the countdown, so the
   * controls hear about it, too.
   */
  private cancelTakeRequest() {
    if (!this.takeRequested) {
      return;
    }

    this.takeRequested = false;
    this.emit("RECORDING_CANCELLED");
  }

  protected closeIdleConnection(reason: string) {
    if (this.mediaTransmissionStarted) {
      return;
    }

    // Clear ownership before destroy(): late events must not replace the primary error.
    this.options.logger.debug(
      summarize("Recorder: closing idle connection", {
        reason,
        connected: this.connected,
        connecting: this.connecting,
        visibilityState: document.visibilityState,
      }),
    );
    this.connectionPhase = "disconnected";
    this.reconnecting = false;
    this.connectionTimeout.clear();
    this.reconnectTimeout.clear();
    this.stopPings();
    this.forgetConnectCallbacks();
    // E.g. in the background: coming back must not start a take on its own.
    this.cancelTakeRequest();
    this.discardSocket();
  }

  public suspendConnection() {
    // Mobile operating systems suspend WebSockets; an unused session can be replaced.
    this.closeIdleConnection("background");
  }

  public recoverConnection() {
    if (!this.canRecoverConnection()) {
      return;
    }

    // Reconnect transport only: camera permission still requires the user's choice.
    this.reconnecting = true;
    this.reconnectAttempts = 0;
    this.initSocket();
  }

  private canRecoverConnection() {
    return (
      this.canReplaceTransport() &&
      !this.validate() &&
      this.isConnectionIdle() &&
      this.isOnline()
    );
  }

  private canReplaceTransport() {
    return (
      !this.mediaTransmissionStarted &&
      !this.unloaded &&
      !this.blocking &&
      // Automatic recoveries stay quiet, so they never pop up a notice the host has hidden.
      !this.socketBlockedError
    );
  }

  private isConnectionIdle() {
    return !this.connected && !this.connecting;
  }

  // Only the first open counts. A closing socket or an unloaded recorder can't connect.
  private canAcceptOpenedSocket(socket: Pick<WebSocket, "readyState">) {
    return !this.connected && socket.readyState !== WebSocket.CLOSING && !this.unloaded;
  }

  private handleStreamError(url2Connect: string, err: unknown) {
    if (isEvent(err)) {
      this.lastSocketError = getEventDetails(err);
    } else {
      this.lastSocketError = serializeError(err);
    }

    const debugLine = summarize(`${PIPE_SYMBOL}Stream *error* event emitted:`, {
      error: serializeError(err),
    });

    this.options.logger.debug(debugLine);

    if (this.shouldIgnoreStreamClose()) {
      this.dropConnection();
      this.stopPings();
      this.discardSocket();
      return;
    }

    if (this.mediaTransmissionStarted) {
      this.failInterruptedRecording();
      return;
    }

    // An idle transport error follows the same recovery path as an idle close.
    this.reconnecting ||= this.canReconnectAfterStreamClose();
    const wasConnected = this.connected;
    this.dropConnection();
    this.stopPings();
    this.announceLostConnection(wasConnected);
    this.handleConnectionFailure({ url2Connect, cause: "error" });
  }

  protected sendPings() {
    this.stopPings();

    this.pingInterval = window.setInterval(() => {
      this.options.logger.debug("Recorder: pinging...");
      // An empty binary message keeps the socket alive. No Node Buffer needed for that.
      this.writeStream(new Uint8Array(0));
    }, this.options.timeouts.pingInterval);
  }

  protected stopPings() {
    if (this.pingInterval === undefined) {
      return;
    }

    this.options.logger.debug("Recorder: stopping pings...");

    window.clearInterval(this.pingInterval);
    this.pingInterval = undefined;
  }

  private handleConnectionFailure(params: {
    url2Connect: string;
    cause: ConnectionFailureReason;
  }) {
    if (this.retryConnection(params)) {
      return;
    }

    this.failConnection(params);
  }

  private retryConnection(params: {
    url2Connect: string;
    cause: ConnectionFailureReason;
  }) {
    if (!this.canRetryConnection()) {
      return false;
    }

    if (this.reconnectTimeout.isPending()) {
      return true;
    }

    // Back off between retries: 1s, 2s, 4s, up to 10s.
    const delayMs = Math.min(1000 * 2 ** this.reconnectAttempts, 10000);
    this.reconnectAttempts++;
    this.stopConnecting();

    this.connectionTimeout.clear();
    this.discardSocket();

    this.options.logger.debug(
      `Recorder: retrying WebSocket connection in ${delayMs}ms (cause ${params.cause}).`,
    );

    this.reconnectTimeout.start(() => {
      if (this.shouldContinueReconnect()) {
        this.initSocket();
      }
    }, delayMs);

    return true;
  }

  private canRetryConnection() {
    return this.wantsRetry() && this.isOnline() && !this.unloaded && !this.blocking;
  }

  /*
   * Lost connections retry for as long as it takes. A first one only gets a couple more
   * tries, then a notice that no longer locks the form, see failConnection().
   */
  private wantsRetry() {
    return (
      this.reconnecting ||
      (this.isFirstConnection() && this.reconnectAttempts < MAX_FIRST_CONNECTION_RETRIES)
    );
  }

  // Nothing has connected since the recorder got built.
  private isFirstConnection() {
    return this.connectionOpenedAt === undefined;
  }

  private shouldContinueReconnect() {
    // A first connection's retry was already budgeted when it got scheduled.
    return (
      (this.reconnecting || this.isFirstConnection()) && !this.unloaded && !this.blocking
    );
  }

  private isOnline() {
    return navigator.onLine;
  }

  /*
   * Browsers hide most details when a socket fails before OPEN.
   * Report here so the UI does not stay stuck on "Connecting".
   * Include what we can observe:
   * - Online status and time spent waiting.
   * - The native close code and reason, if available.
   */
  private failConnection(params: {
    url2Connect: string;
    cause: ConnectionFailureReason;
  }) {
    if (this.shouldIgnoreConnectionFailure()) {
      return;
    }

    this.connectionFailed = true;
    this.stopConnecting();
    this.reconnecting = false;
    this.forgetConnectCallbacks();
    this.cancelTakeRequest();
    const reconnectAttempts = this.reconnectAttempts;
    this.reconnectAttempts = 0;

    this.reconnectTimeout.clear();
    this.connectionTimeout.clear();

    const { url2Connect, cause } = params;

    const online = this.isOnline();
    const elapsedMs = this.connectingStartedAt
      ? Date.now() - this.connectingStartedAt
      : undefined;
    const closeEvent = this.lastCloseEvent;
    const socketError = this.lastSocketError;

    const contents = {
      cause,
      transportPhase: this.connectionOpenedAt === undefined ? "initial" : "idle",
      mediaTransmissionStarted: this.mediaTransmissionStarted,
      recordingActive: this.recordingActive,
      framesCount: this.framesCount,
      samplesCount: this.samplesCount,
      reconnectAttempts,
      connectionOpenedAt: this.connectionOpenedAt,
      automation: getAutomationSignals(),
      closeCode: closeEvent?.code,
      closeReason: closeEvent?.reason,
      elapsedMs,
      online,
      secureContext: globalThis.isSecureContext,
      socketReadyState: this.stream?.socket.readyState,
      timeoutMs: this.options.timeouts.connection,
      url: url2Connect,
      unloaded: this.unloaded,
      userMediaLoaded: this.userMediaLoaded,
      userMediaLoading: this.userMediaLoading,
      wasClean: closeEvent?.wasClean,
      socketError,
      // Counters and buffer state of the failed socket, if it got that far.
      socket: this.getSocketDiagnostics(),
      blocking: this.blocking,
      visibilityState: document.visibilityState,
    };

    const debugLine = summarize("Recorder: failConnection() diagnostic", contents);

    this.options.logger.debug(debugLine);

    let explanation: string;

    if (!online) {
      // The container reconnects on the browser's online event, so nobody has to reload.
      explanation =
        "Your device appears to be offline. The recorder reconnects as soon as it's back online.";
    } else if (cause === "timeout") {
      explanation = `The server at ${url2Connect} did not respond within ${this.options.timeouts.connection}ms, even though your device is online. This usually points to a firewall or proxy silently dropping the connection. Please try a different network. If the problem persists, contact us.`;
    } else if (cause === "error") {
      explanation = `An error occurred while connecting to ${url2Connect}. Please check your internet connection and try again. If the problem persists, contact us.`;
    } else {
      const closeSuffix = closeEvent ? ` (code ${closeEvent.code})` : "";
      explanation = `Connection to ${url2Connect} is closed${closeSuffix}. Please check your internet connection and try again. If the problem persists, contact us.`;
    }

    this.discardSocket();

    const err = createError({
      message: "Unable to connect to the server",
      explanation,
      options: this.options,
      cause: contents,
      exc: socketError
        ? new Error("WebSocket connection error", { cause: socketError })
        : undefined,
      // Tells the container that reconnecting heals this one, see Container.canRecover().
      classList: [VideomailError.CONNECTION_PROBLEM],
    });

    /*
     * Recoverable: nothing got recorded yet, so there's nothing to lock. A blocking notice
     * used to disable the whole form, text fields included, and the recorder refused to
     * reconnect. Without a reload button, as in apps, people had to force-quit.
     */
    this.emit("ERROR", { err, recoverable: true });
  }

  private shouldIgnoreConnectionFailure() {
    return (
      this.connectionFailed ||
      this.connected ||
      Boolean(this.unloaded) ||
      this.validate() ||
      (this.blocking && !this.mediaTransmissionStarted)
    );
  }

  /*
   * A detected crawler gets no connection, but it mustn't fail silently any more 🤖
   *
   * Real people can be misdetected, like CUBOT phones once were, and were left with
   * a recorder that never got ready. So this raises an ERROR, which the container
   * shows and reports:
   *
   * - Recoverable, so the notice doesn't lock the host form. A videomail still never
   *   goes without its video, see Container.isVideoRequired().
   * - Its message starts like our other crawler errors, so the server can keep it
   *   out of email alerts while still logging it.
   * - Raised after the current build or record call, so the form still finishes
   *   building and keeps handling submissions.
   */
  private raiseAutomatedUserAgentError(
    automation: ReturnType<typeof getAutomationSignals>,
  ) {
    const err = createError({
      message: "Automated crawler: recording is switched off in this browser",
      explanation:
        "This browser looks automated, like a search engine robot, so recording is switched off here. If you're a person, sorry about that! Please try another browser.",
      options: this.options,
      // The full user agent shows which part looked automated, should it be a mistake.
      cause: { automation, transportStage: "skipped", userAgent: navigator.userAgent },
    });

    queueMicrotask(() => {
      if (!this.unloaded) {
        this.emit("ERROR", { err, recoverable: true });
      }
    });
  }

  /*
   * Recoverable, so the notice doesn't lock the form any more. A videomail never goes
   * without its video though 🎥 The container keeps one required for as long as this
   * lasts, see Container.isVideoRequired().
   *
   * Raising the same error object again reports it only once, see ErrorReporter.
   */
  private raiseSocketBlockedError(err: VideomailError) {
    // E.g. a tap on Record asked for a take, which can't ever start here.
    this.cancelTakeRequest();
    this.emit("ERROR", { err, recoverable: true });
  }

  // While true, the container keeps a video required, see Container.isVideoRequired().
  public isSocketBlockedInBrowser() {
    return this.socketBlockedError !== undefined;
  }

  protected initSocket(cb?: () => void) {
    if (this.connected) {
      this.options.logger.debug(
        "Recorder: already **connected**. Not going to initialize a new WebSocket connection.",
      );

      cb?.();
      return;
    }

    if (this.connecting) {
      this.options.logger.debug(
        "Recorder: already **connecting**. Not going to initialize a new WebSocket connection.",
      );

      this.waitForConnection(cb);
      return;
    }

    if (this.socketBlockedError) {
      // Constructing again would only fail again. Show why instead, e.g. after a tap on Record.
      this.options.logger.debug(
        "Recorder: not trying again, this browser blocks WebSocket connections",
      );
      this.raiseSocketBlockedError(this.socketBlockedError);
      return;
    }

    this.reconnectTimeout.clear();

    const automation = getAutomationSignals();

    if (isChromatic()) {
      // Allow chromatic to record, so we don't block it.
    } else {
      // Crawlers can't record, so they never get a connection.
      if (automation.userAgentMatched) {
        this.stopConnecting();
        this.options.logger.debug(
          "Recorder: skipping web socket connection for an automated crawler",
        );
        this.raiseAutomatedUserAgentError(automation);
        return;
      }
    }

    this.connectionPhase = "connecting";
    this.connectionFailed = false;
    this.connectingStartedAt = Date.now();
    this.lastCloseEvent = undefined;
    this.lastSocketError = undefined;

    this.emit("CONNECTING");

    let url2Connect: string;

    try {
      // Throws for an invalid socketUrl, before any socket gets opened.
      url2Connect = getSocketUrl(this.options);
    } catch (exc) {
      this.connectionPhase = "disconnected";

      const err = createError({
        message: "Invalid WebSocket URL",
        explanation: `The configured socketUrl "${this.options.socketUrl}" is not a valid URL. Please check your videomail-client configuration.`,
        options: this.options,
        exc,
      });

      this.emit("ERROR", { err });

      return;
    }

    this.options.logger.debug(
      `Recorder: initializing web socket stream to ${url2Connect}`,
    );

    let nativeSocket: WebSocket;

    try {
      nativeSocket = new WebSocket(url2Connect);
    } catch (exc) {
      this.connectionPhase = "disconnected";

      const diagnostic = getWebSocketDiagnostic(url2Connect);
      const connectionPhase = this.connectionOpenedAt === undefined ? "initial" : "idle";

      /*
       * People read the explanation on screen, so it stays in plain words. Technical
       * details go into the cause below, which our error reports include.
       */
      let message: string;
      let explanation: string;
      let blockedInBrowser = false;

      if (diagnostic.looksAutomated) {
        // The server keeps this explanation out of email alerts while still logging it.
        message = "Automated crawler: WebSocket not supported in this environment";
        explanation =
          "Headless crawlers cannot use Videomail's WebSocket. No action needed.";
      } else if (diagnostic.rejectsValidUrls) {
        /*
         * Even our known-good probe URLs failed, so this browser's WebSocket isn't the real
         * one, see getWebSocketDiagnostic(). No network was involved yet, so "check your
         * connection" would send people on a wild goose chase 🪿 Point them to what helps
         * instead. Turning off an extension only counts after a reload, hence that hint.
         */
        blockedInBrowser = true;
        message = "Your browser blocked the connection to the server";
        explanation =
          "Something inside this browser stopped the recorder's connection before it reached the internet. Browser extensions, security software or modified browsers can do this. Please turn them off for this site and reload the page, or try another browser.";
      } else {
        // Construction threw before a usable socket existed, unlike a later handshake or stream failure.
        message = `Failed to construct WebSocket to ${url2Connect}`;
        explanation =
          "Please check your connection and try again. If the problem persists, contact us.";
      }

      const err = createError({
        message,
        explanation,
        options: this.options,
        exc,
        // Keep constructor failures distinct from handshake and stream failures.
        cause: {
          automation,
          transportStage: "constructor",
          transportPhase: this.mediaTransmissionStarted ? "recording" : connectionPhase,
          mediaTransmissionStarted: this.mediaTransmissionStarted,
          webSocketDiagnostic: diagnostic.details,
        },
      });

      if (blockedInBrowser) {
        // Kept, so later attempts show this notice again rather than failing anew.
        this.socketBlockedError = err;
        this.raiseSocketBlockedError(err);
        return;
      }

      this.emit("ERROR", { err });

      // No need to continue further
      return;
    }

    // Handlers check against this stream, so a replaced one's late events are ignored.
    const stream = new SocketStream(nativeSocket);
    this.stream = stream;

    this.waitForConnection(cb);
    this.startConnectionTimeout(url2Connect);
    this.listenToStream(stream, url2Connect);
  }

  private startConnectionTimeout(url2Connect: string) {
    this.connectionTimeout.start(() => {
      if (this.isOnline() && this.isUserMediaLoaded()) {
        // Most likely because the Videomail server has restarted during a deployment.
        // In that case, reconnecting is the appropriate action.

        this.options.logger.debug(
          `${PIPE_SYMBOL}Reconnecting due to connection timeout.`,
        );

        this.reconnecting = true;
        this.handleConnectionFailure({ url2Connect, cause: "timeout" });
      } else {
        /*
         * Covers the case where the connection stalls instead of being refused, for
         * example when packets to the host are silently dropped. Then neither an error
         * nor a close event ever arrives and only the OS level timeout would end it.
         */
        this.handleConnectionFailure({ url2Connect, cause: "timeout" });
      }
    }, this.options.timeouts.connection);
  }

  private listenToStream(stream: SocketStream, url2Connect: string) {
    stream.on("close", (closeDetails) => {
      if (this.stream === stream) {
        // Keep the native details for reports. Code 1006, for example, means it dropped.
        this.lastCloseEvent = closeDetails;
        this.handleStreamClose(url2Connect);
      }
    });

    stream.on("connect", () => {
      if (this.stream === stream) {
        this.handleStreamConnect(stream);
      }
    });

    stream.on("data", (text) => {
      if (this.stream === stream) {
        this.handleStreamData(text);
      }
    });

    // Browsers close a socket right after an error, so its close details come along.
    stream.on("error", (event, closeDetails) => {
      if (this.stream === stream) {
        this.lastCloseEvent = closeDetails;
        this.handleStreamError(url2Connect, event);
      }
    });

    stream.on("drain", () => {
      if (this.stream === stream) {
        this.handleStreamDrain(stream);
      }
    });
  }

  private handleStreamConnect(stream: SocketStream) {
    this.options.logger.debug(`${PIPE_SYMBOL}Stream *connect* event emitted`);

    this.connectionTimeout.clear();

    if (this.canAcceptOpenedSocket(stream.socket)) {
      this.connectionPhase = "connected";
      this.connectionOpenedAt = Date.now();
      this.unloaded = false;
      this.reconnecting = false;
      this.reconnectAttempts = 0;
      this.reconnectTimeout.clear();

      this.emit("CONNECTED");

      this.runConnectCallbacks();
    }
  }

  private handleStreamData(text: string) {
    // No log line: a confirmation arrives for every frame, and
    // executeCommand() already logs everything else.
    try {
      // Both stay inside this try, so a command that fails to run is reported, too.
      this.executeCommand(parseServerCommand(text));
    } catch (exc) {
      this.options.logger.error(`Failed to parse command: ${exc}`);

      const err = createError({
        message: "Invalid server command",
        // Show the raw text, see https://github.com/binarykitchen/videomail.io/issues/288
        explanation: `Contact us. The invalid command was: ${text}.`,
        options: this.options,
        exc,
      });

      this.emit("ERROR", { err });
    }
  }

  protected writeCommand(
    command: string,
    args?: RecorderOutgoingCommandArgs,
    cb?: () => void,
  ) {
    if (!this.connected) {
      this.options.logger.debug(`Reconnecting for the command ${command} …`);

      this.initSocket(() => {
        this.writeCommand(command, args, cb);
      });
    } else if (this.stream) {
      if (args) {
        this.options.logger.debug(`$ ${command} with ${pretty(args)}`);
      } else {
        this.options.logger.debug(`$ ${command}`);
      }

      const commandObj = { command, args };

      /*
       * TODO Revisit sending logs with commands. Large log arrays were rejected.
       * They may help diagnose near-zero frame rates. Consider debug-only use.
       *
       * if (this.options.logger && options.logger.getLines) {
       *   commandObj.logLines = options.logger.getLines()
       * }
       */

      // UTF-8 JSON bytes, which browsers send natively, unlike Node's Buffer.
      this.writeStream(
        encodeJson(commandObj),
        cb
          ? {
              onFlushedCallback: () => {
                queueMicrotask(cb);
              },
            }
          : undefined,
      );
    }
  }
}

export default RecorderConnection;
