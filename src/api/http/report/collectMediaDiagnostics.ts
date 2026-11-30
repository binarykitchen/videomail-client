export interface MediaDiagnostics {
  // Whether this page may use a camera at all: secure context and the capture APIs.
  diagnostics: string[];
  supportedConstraints: MediaTrackSupportedConstraints | undefined;
  enumerateDevices: MediaDeviceInfo[] | undefined;
}

// What the browser tells us about camera access, for error reports.
async function collectMediaDiagnostics() {
  const mediaDevicesType = typeof navigator.mediaDevices;
  // lib.dom marks this property as required, but secure-context restrictions can omit it.
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
  const getUserMediaType = typeof navigator.mediaDevices?.getUserMedia;
  const diagnostics = [
    `secureContext=${String(globalThis.isSecureContext)}`,
    `mediaDevices=${mediaDevicesType}`,
    `getUserMedia=${getUserMediaType}`,
  ];

  let supportedConstraints: MediaTrackSupportedConstraints | undefined;
  let enumerateDevices: MediaDeviceInfo[] | undefined;

  try {
    // Insecure pages may not expose mediaDevices.
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
    if (navigator.mediaDevices) {
      supportedConstraints = navigator.mediaDevices.getSupportedConstraints();
      enumerateDevices = await navigator.mediaDevices.enumerateDevices();
    }
  } catch {
    supportedConstraints = undefined;
    enumerateDevices = undefined;
  }

  const mediaDiagnostics: MediaDiagnostics = {
    diagnostics,
    supportedConstraints,
    enumerateDevices,
  };

  return mediaDiagnostics;
}

export default collectMediaDiagnostics;
