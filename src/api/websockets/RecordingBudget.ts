import type { RecordingBudgetSnapshot } from "../../types/command";
import isObjectLike from "../../util/isObjectLike";

const WARNING_REMAINING_FRACTION = 0.1;

function isNonNegativeInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function validateSnapshot(
  snapshot: unknown,
): asserts snapshot is RecordingBudgetSnapshot {
  if (
    !isObjectLike(snapshot) ||
    !("remainingBytes" in snapshot) ||
    !isNonNegativeInteger(snapshot.remainingBytes) ||
    !("mediaCount" in snapshot) ||
    !isNonNegativeInteger(snapshot.mediaCount) ||
    !("maxFrameBytes" in snapshot) ||
    !isNonNegativeInteger(snapshot.maxFrameBytes) ||
    snapshot.maxFrameBytes === 0
  ) {
    throw new TypeError("Invalid recording budget from the server.");
  }
}

class RecordingBudget {
  private readonly maxFrameBytes: number;
  private readonly warningRemainingBytes: number;
  private readonly pending = new Map<number, number>();
  private remainingBytes: number;
  private pendingBytes = 0;
  private submittedMediaCount = 0;
  private acknowledgedMediaCount = 0;
  private firstFrameType?: string | undefined;
  private warned = false;

  public constructor(snapshot: unknown) {
    validateSnapshot(snapshot);

    if (snapshot.mediaCount !== 0 || snapshot.remainingBytes === 0) {
      throw new TypeError("The server did not send a fresh recording budget.");
    }

    this.maxFrameBytes = snapshot.maxFrameBytes;
    this.remainingBytes = snapshot.remainingBytes;
    this.warningRemainingBytes = snapshot.remainingBytes * WARNING_REMAINING_FRACTION;
  }

  public acknowledge(snapshot: unknown) {
    validateSnapshot(snapshot);

    if (
      snapshot.mediaCount < this.acknowledgedMediaCount ||
      snapshot.mediaCount > this.submittedMediaCount ||
      snapshot.remainingBytes > this.remainingBytes ||
      snapshot.maxFrameBytes !== this.maxFrameBytes
    ) {
      throw new TypeError("The server sent an inconsistent recording budget.");
    }

    // Both kinds of media share one ordered socket, including the local write queue.
    for (const [mediaCount, bytes] of this.pending) {
      if (mediaCount > snapshot.mediaCount) {
        break;
      }

      this.pending.delete(mediaCount);
      this.pendingBytes -= bytes;
    }

    this.acknowledgedMediaCount = snapshot.mediaCount;
    this.remainingBytes = snapshot.remainingBytes;
  }

  public reserve(byteLength: number, frameType?: string) {
    const needsConversion =
      frameType !== undefined &&
      this.firstFrameType !== undefined &&
      frameType !== this.firstFrameType;
    // The server keeps the first frame's format on disk. Conversion can enlarge a frame.
    const cost = needsConversion ? Math.max(byteLength, this.maxFrameBytes) : byteLength;
    const availableBytes = this.remainingBytes - this.pendingBytes;

    if (cost > availableBytes) {
      return "full";
    }

    this.firstFrameType ??= frameType;
    this.submittedMediaCount++;
    this.pending.set(this.submittedMediaCount, cost);
    this.pendingBytes += cost;

    if (!this.warned && availableBytes - cost <= this.warningRemainingBytes) {
      this.warned = true;
      return "near";
    }

    return "ok";
  }
}

export default RecordingBudget;
