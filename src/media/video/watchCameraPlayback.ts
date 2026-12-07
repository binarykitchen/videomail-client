import canUseVideoFrameCallbacks from "./canUseVideoFrameCallbacks";
import isPreviewVisible from "./isPreviewVisible";

const CHECK_INTERVAL_MS = 1000;
const STALL_TIMEOUT_MS = 3000;
const STABLE_PLAYBACK_CHECKS = 3;

interface PlaybackWatch {
  hasLiveVideoTrack: () => boolean;
  onStable: () => void;
  onStalled: () => void;
}

function watchCameraPlayback(video: HTMLVideoElement, watch: PlaybackWatch) {
  let lastProgressAt = performance.now();
  let lastCheckAt = lastProgressAt;
  let lastMediaTime = video.currentTime;
  let frameRequest: number | undefined;
  let framePresentedAt: number | undefined;
  let stableChecks = 0;

  const canWatchFrames = canUseVideoFrameCallbacks(video);

  function requestFrame() {
    if (canWatchFrames && frameRequest === undefined) {
      // Sample actual frames once per check, rather than adding work to every frame.
      frameRequest = video.requestVideoFrameCallback(() => {
        frameRequest = undefined;
        framePresentedAt = performance.now();
      });
    }
  }

  function stop() {
    window.clearInterval(interval);
    if (frameRequest !== undefined) {
      video.cancelVideoFrameCallback(frameRequest);
      frameRequest = undefined;
    }
  }

  function check() {
    const now = performance.now();
    const mediaTime = video.currentTime;
    const wasSuspended = now - lastCheckAt > CHECK_INTERVAL_MS * 2;

    lastCheckAt = now;

    if (wasSuspended || !isPreviewVisible(video)) {
      // iOS can suspend JavaScript too, leaving no background timer ticks to observe.
      lastProgressAt = now;
      lastMediaTime = mediaTime;
      framePresentedAt = undefined;
      stableChecks = 0;
      return;
    }

    const progressAt = canWatchFrames
      ? framePresentedAt
      : mediaTime !== lastMediaTime
        ? now
        : undefined;

    // A muted track can still advance the clock or deliver black frames.
    if (progressAt !== undefined && watch.hasLiveVideoTrack()) {
      lastProgressAt = progressAt;
      stableChecks++;
      if (stableChecks === STABLE_PLAYBACK_CHECKS) {
        watch.onStable();
      }
    } else {
      stableChecks = 0;
    }

    framePresentedAt = undefined;
    lastMediaTime = mediaTime;

    if (now - lastProgressAt >= STALL_TIMEOUT_MS) {
      stop();
      watch.onStalled();
      return;
    }

    requestFrame();
  }

  const interval = window.setInterval(check, CHECK_INTERVAL_MS);
  requestFrame();

  return stop;
}

export default watchCameraPlayback;
