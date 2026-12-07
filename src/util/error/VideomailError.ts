import type { BrowserStats } from "../../types/BrowserStats";
import type { VideomailErrorVersions } from "../../types/error";
import type { VideomailClientOptions } from "../../types/options";
import getBrowser from "../browser/getBrowser";
import HTTPVideomailError from "./HTTPVideomailError";

export interface ErrData extends ErrorOptions {
  explanation: string | undefined;
  logLines?: string[] | undefined;
  err?: Error | undefined;
}

// V8's own extra, in Chrome but not in Safari or Firefox, so browser types don't know it.
interface StackCapturingErrorConstructor extends ErrorConstructor {
  captureStackTrace: (target: object, constructorOpt?: unknown) => void;
}

function canCaptureStackTrace(
  errorConstructor: ErrorConstructor,
): errorConstructor is StackCapturingErrorConstructor {
  return (
    "captureStackTrace" in errorConstructor &&
    typeof errorConstructor.captureStackTrace === "function"
  );
}

class VideomailError extends HTTPVideomailError {
  public readonly title = "Error from videomail-client npm package";
  public readonly location = window.location.href;

  public logLines?: string[] | undefined;
  public whitelistKey: string | undefined;

  // Keep the original error for details the report fields may not cover.
  public err?: Error | undefined;
  public promise?: Promise<any> | undefined;
  public reason?: any;
  public browser: BrowserStats["browser"];
  public device?: BrowserStats["device"] | undefined;
  public engine: BrowserStats["engine"];
  public os?: BrowserStats["os"] | undefined;
  public screen: string;
  public orientation?: string | undefined;
  public versions?: VideomailErrorVersions | undefined;

  private readonly classList?: string[] | undefined;

  public static readonly PERMISSION_DENIED = "PERMISSION_DENIED";
  public static readonly NOT_ALLOWED_ERROR = "NotAllowedError";
  public static readonly DOM_EXCEPTION = "DOMException";
  public static readonly STARTING_FAILED = "Starting video failed";
  public static readonly MEDIA_DEVICE_NOT_SUPPORTED = "MediaDeviceNotSupported";
  public static readonly BROWSER_PROBLEM = "browser-problem";
  public static readonly WEBCAM_PROBLEM = "webcam-problem";
  // The server couldn't be reached. Reconnecting heals it, unlike most other errors.
  public static readonly CONNECTION_PROBLEM = "connection-problem";
  public static readonly OVERCONSTRAINED = "OverconstrainedError";
  public static readonly NOT_READABLE_ERROR = "NotReadableError";
  public static readonly SECURITY_ERROR = "SecurityError";
  public static readonly TRACK_START_ERROR = "TrackStartError";
  public static readonly INVALID_STATE_ERROR = "InvalidStateError";

  public constructor(
    message: string,
    options: VideomailClientOptions,
    classList?: string[],
    errData?: ErrData,
  ) {
    super(message, errData);

    this.explanation = errData?.explanation;
    this.logLines = errData?.logLines;
    this.whitelistKey = options.whitelistKey;

    this.classList = classList;

    const browser = getBrowser(options);
    const usefulClientData = browser.getUsefulData();

    this.browser = usefulClientData.browser;
    this.device = usefulClientData.device.type ? usefulClientData.device : undefined;
    this.engine = usefulClientData.engine;
    this.os = usefulClientData.os;

    this.screen = [screen.width, screen.height, screen.colorDepth].join("×");

    // Safari before 16.4 has no screen.orientation, and neither has jsdom for our tests.
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- see above
    if (screen.orientation) {
      this.orientation = screen.orientation.type;
    }

    this.err = errData?.err;

    const stackTarget = errData?.cause ?? errData?.err;

    if (stackTarget) {
      if (canCaptureStackTrace(Error)) {
        Error.captureStackTrace(stackTarget, VideomailError);
      }
    }
  }

  private hasClass(name: string) {
    return this.classList?.includes(name);
  }

  public isBrowserProblem() {
    return this.hasClass(VideomailError.BROWSER_PROBLEM);
  }

  public isConnectionProblem() {
    return Boolean(this.hasClass(VideomailError.CONNECTION_PROBLEM));
  }

  // The notifier uses these classes to style different errors.
  public getClassList() {
    return this.classList;
  }
}

export default VideomailError;
