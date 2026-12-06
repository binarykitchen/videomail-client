import type { ErrorObject } from "serialize-error";

export interface RecordingBudgetSnapshot {
  remainingBytes: number;
  mediaCount: number;
  maxFrameBytes: number;
}

// Server data needs checking. Any field may be missing.
export interface VideomailCommandArgs {
  frame?: number;
  key?: string | undefined;
  err?: ErrorObject;
  sample?: number;
  mp4?: string;
  webm?: string;
  duration?: number;
  recordingBudget?: RecordingBudgetSnapshot;
}

export interface VideomailCommand {
  command: string;
  args?: VideomailCommandArgs;
}
