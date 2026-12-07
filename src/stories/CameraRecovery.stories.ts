import { ws } from "msw";
import { expect, userEvent, waitFor, within } from "storybook/test";
import type { Meta, StoryObj } from "storybook-html-rsbuild";

import stopMediaStream from "../media/video/stopMediaStream";
import type { VideomailCommand } from "../types/command";
import type { PartialVideomailClientOptions } from "../types/options";
import Browser from "../util/browser/Browser";
import { createStoryClient } from "./util/storyLifecycle";

const DEMO_SOCKET_URL = "wss://camera.storybook.test/ws";

interface StoryOptions extends PartialVideomailClientOptions {
  scenario: "pause" | "interrupt" | "fail";
}

function mockRecordingSocket() {
  return ws.link(DEMO_SOCKET_URL).addEventListener("connection", ({ client }) => {
    let frame = 0;
    const decoder = new TextDecoder();
    const send = (command: VideomailCommand) => {
      client.send(JSON.stringify(command));
    };
    send({ command: "ready" });

    client.addEventListener("message", ({ data }) => {
      if (!(data instanceof Uint8Array) && !(data instanceof ArrayBuffer)) {
        return;
      }
      const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
      if (bytes.length === 0) {
        return; // A paused recorder sends empty pings.
      }
      // JPEG frames start with FF D8; JSON messages start with an opening brace.
      if (bytes[0] === 0xff) {
        send({ command: "confirmFrame", args: { frame: ++frame } });
      } else {
        const command: unknown = JSON.parse(decoder.decode(bytes));
        if (command && typeof command === "object" && "command" in command) {
          if (command.command === "stop") {
            send({ command: "beginVideoEncoding" });
            queueMicrotask(() => {
              send({
                command: "preview",
                args: {
                  key: "00000000-0000-6000-8000-000000000001",
                  mp4: `${window.location.origin}/videos/hamster-andele.mp4?`,
                  duration: 1,
                },
              });
            });
            frame = 0;
          }
        }
      }
    });
  });
}

function mockCamera() {
  const canvas = document.createElement("canvas");
  canvas.width = 320;
  canvas.height = 240;
  const context = canvas.getContext("2d");
  if (!context) {
    throw new Error("The demo camera needs a 2D canvas.");
  }

  let offset = 0;
  let timer: number | undefined;
  let stream: MediaStream | undefined;
  let failNextRequest = false;
  const paint = () => {
    context.fillStyle = "#fafafa";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.fillStyle = "#d9ebff";
    context.fillRect(offset, 0, 48, canvas.height);
    offset = (offset + 8) % canvas.width;
  };

  const { mediaDevices } = navigator;
  const previousRequest = Object.getOwnPropertyDescriptor(mediaDevices, "getUserMedia");
  const previousIsIOS = Object.getOwnPropertyDescriptor(Browser.prototype, "isIOS");
  if (!previousIsIOS) {
    throw new Error("The demo needs the recorder's iOS playback monitor.");
  }
  // Run the iOS playback watchdog even when opening this story on a desktop.
  Browser.prototype.isIOS = () => true;
  Object.defineProperty(mediaDevices, "getUserMedia", {
    configurable: true,
    value: () => {
      if (failNextRequest) {
        failNextRequest = false;
        return Promise.reject(
          new DOMException("Simulated camera interruption", "NotReadableError"),
        );
      }
      window.clearInterval(timer);
      stopMediaStream(stream);
      stream = canvas.captureStream(12);
      paint();
      timer = window.setInterval(paint, 100);
      return Promise.resolve(stream);
    },
  });

  return {
    freeze(failOnce: boolean) {
      // Leave the track live while its picture stops changing.
      window.clearInterval(timer);
      failNextRequest = failOnce;
    },
    restore() {
      window.clearInterval(timer);
      stopMediaStream(stream);
      Object.defineProperty(Browser.prototype, "isIOS", previousIsIOS);
      if (previousRequest) {
        Object.defineProperty(mediaDevices, "getUserMedia", previousRequest);
      } else {
        Reflect.deleteProperty(mediaDevices, "getUserMedia");
      }
    },
  };
}

const meta: Meta<StoryOptions> = {
  title: "Record/Camera recovery",
  tags: ["!autodocs"],
  args: {
    scenario: "interrupt",
    disableSubmit: true,
    reportErrors: false,
    socketUrl: DEMO_SOCKET_URL,
    image: { types: ["jpeg"] },
    video: { width: 360, height: 270, countdown: false, limitSeconds: 120, fps: 10 },
    text: {
      pausedHint: "Stay here to keep your recording.",
      buttons: { preview: "Stop" },
    },
  },
  beforeEach({ msw, canvasElement, args }) {
    const camera = mockCamera();
    msw.use(mockRecordingSocket());
    const interrupt = (event: MouseEvent) => {
      if (
        event.target instanceof HTMLButtonElement &&
        event.target.hasAttribute("data-freeze-camera")
      ) {
        camera.freeze(args.scenario === "fail");
      }
    };
    canvasElement.addEventListener("click", interrupt);
    return () => {
      canvasElement.removeEventListener("click", interrupt);
      camera.restore();
    };
  },
  render: ({ scenario, ...options }) => {
    const client = createStoryClient(options);
    const section = document.createElement("section");
    const instructions = document.createElement("p");
    section.append(instructions);

    if (scenario === "pause") {
      instructions.textContent = "A paused take over a bright, simulated camera preview.";
    } else {
      instructions.textContent =
        scenario === "fail"
          ? "Record, interrupt the camera, then try Resume or Stop after the notice."
          : "Record, then interrupt the camera. The picture should move again without pressing Resume.";
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = "Simulate camera interruption";
      button.setAttribute("data-freeze-camera", "");
      button.disabled = true;
      client.on("RECORDING", () => (button.disabled = false));
      client.on("RESUMING", () => (button.disabled = false));
      client.on("PAUSED", () => (button.disabled = true));
      client.on("STOPPING", () => (button.disabled = true));
      section.append(button);
    }

    section.append(client.show());
    return section;
  },
};

type Story = StoryObj<StoryOptions>;

export const PausedOnBrightPreview: Story = {
  args: { scenario: "pause" },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const record = await canvas.findByRole("button", { name: "Record video" });
    await waitFor(() => expect(record).toBeEnabled());
    await userEvent.click(record);
    await userEvent.click(await canvas.findByRole("button", { name: "Pause" }));
    await expect(canvas.getByText("Stay here to keep your recording.")).toBeVisible();
  },
};

export const CameraInterruption: Story = {};

export const CameraRecoveryFails: Story = {
  args: { scenario: "fail" },
};

export default meta;
