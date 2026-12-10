import type { FormMethodType } from "../../api/http/FormMethod";
import { FormMethod } from "../../api/http/FormMethod";
import Resource from "../../api/http/Resource";
import createError from "../../util/error/createError";
import VideomailError from "../../util/error/VideomailError";
import mergeWithDefaultOptions from "../../util/options/mergeWithDefaultOptions";
import Container from "../container";
import type { FormInputs } from "../form";

interface ContainerInternals {
  options: ReturnType<typeof mergeWithDefaultOptions>;
  emit: (
    eventName: "ERROR",
    params: { exc?: unknown; err?: VideomailError; recoverable?: boolean },
  ) => void;
  emitter: { events: Partial<Record<string, unknown[]>> };
  visuals: {
    pauseOrResume: () => void;
    recordOrStop: () => void;
    record: () => void;
    show: () => void;
    getRecorder: () => {
      recoverConnection: () => void;
      hasTakeInProgress: () => boolean;
    };
    getRecordingDimensions: () => { width: number; height: number } | undefined;
    getRecorderWidth: (responsive: boolean) => { unit: string; value: number };
    getRecorderHeight: (responsive: boolean) => { unit: string; value: number };
    isUserMediaLoaded: () => boolean | undefined;
    isConnected: () => boolean;
    isHidden: () => boolean;
    isSocketBlockedInBrowser: () => boolean;
    isReplayShown: () => boolean;
  };
  form?: { transformFormData: (inputs: FormInputs) => FormInputs };
  resource: {
    form: (data: Record<string, unknown>, url: string) => Promise<unknown>;
    post: (data: FormInputs) => Promise<unknown>;
  };
  submitVideomail: (inputs: FormInputs, method: FormMethodType) => Promise<unknown>;
}

function getInternals(container: Container) {
  return container as unknown as ContainerInternals;
}

// Fires the browser's own visibilitychange event, with document.hidden to match.
function changeVisibility(visible: boolean) {
  vi.spyOn(document, "hidden", "get").mockReturnValue(!visible);
  document.dispatchEvent(new Event("visibilitychange"));
}

// Built containers listen on the document, so each test unloads its own afterwards.
const visibilityContainers = new Set<Container>();

function createVisibilityFixture(enableAutoPause = true, loadUserMediaOnRecord = false) {
  const container = new Container(
    mergeWithDefaultOptions({
      enableAutoPause,
      enablePause: true,
      loadUserMediaOnRecord,
    }),
  );
  const pause = vi.spyOn(container, "pause").mockImplementation(() => undefined);
  const resume = vi.spyOn(container, "resume").mockImplementation(() => undefined);
  const recover = vi.spyOn(container, "recoverCamera").mockResolvedValue(true);
  container.build();
  visibilityContainers.add(container);

  return { container, pause, resume, recover, visibility: { change: changeVisibility } };
}

function buildExternalSubmitFixture(
  formId = "someForm",
  submitMarkup = `<input id="external-submit" type="button" value="Submit">`,
  enableAutoValidation = false,
) {
  document.body.innerHTML = `
    <form action="/contact" method="post">
      <input name="from" type="email" value="signer@example.test" required>
      <input name="subject" value="Hello" required>
      <div id="videomail-target"></div>
    </form>
    ${submitMarkup}
  `;
  const formElement = document.querySelector("form");
  const submitButton = document.querySelector<HTMLInputElement | HTMLButtonElement>(
    "#external-submit",
  );

  if (!formElement || !submitButton) {
    throw new Error("Missing external submit fixture controls");
  }

  if (formId) {
    formElement.id = formId;
  }

  const container = new Container(
    mergeWithDefaultOptions({
      enableAutoValidation,
      selectors: {
        containerId: "videomail-target",
        formId,
        submitButtonSelector: "#external-submit",
      },
    }),
  );
  const submitAll = vi.spyOn(container, "submitAll").mockResolvedValue(undefined);
  container.build();

  return { container, formElement, submitButton, submitAll };
}

function buildKeyboardClient(containerId: string, enablePause = true) {
  const container = new Container(
    mergeWithDefaultOptions({
      enablePause,
      selectors: { containerId },
    }),
  );
  const visuals = getInternals(container).visuals;
  const pauseOrResume = vi.spyOn(visuals, "pauseOrResume");
  const recordOrStop = vi.spyOn(visuals, "recordOrStop");

  container.build();

  return { container, pauseOrResume, recordOrStop };
}

function createSpaceKeyEvent(options: KeyboardEventInit = {}) {
  return new KeyboardEvent("keydown", {
    code: "Space",
    bubbles: true,
    cancelable: true,
    ...options,
  });
}

describe("Container", () => {
  afterEach(() => {
    visibilityContainers.forEach((container) => {
      container.unload();
    });
    visibilityContainers.clear();
    document.body.innerHTML = "";
    document.documentElement.classList.remove("wait");
    vi.restoreAllMocks();
  });

  it.each(["recording", "paused", "countdown"])(
    "pauses %s when the document goes into the background",
    (state) => {
      const { container, visibility, pause } = createVisibilityFixture();
      vi.spyOn(container, "isRecording").mockReturnValue(state === "recording");
      vi.spyOn(container, "isPaused").mockReturnValue(state === "paused");
      vi.spyOn(container, "isCountingDown").mockReturnValue(state === "countdown");

      visibility.change(false);

      expect(pause).toHaveBeenCalledOnce();
    },
  );

  it("recovers on foreground without silently resuming a countdown or take", () => {
    const { container, visibility, resume, recover } = createVisibilityFixture();
    vi.spyOn(container, "isCountingDown").mockReturnValue(true);

    visibility.change(true);

    expect({
      recoveries: recover.mock.calls.length,
      resumes: resume.mock.calls.length,
    }).toEqual({ recoveries: 1, resumes: 0 });
  });

  it("does not bypass lazy camera consent when the app foregrounds", () => {
    const { visibility, recover } = createVisibilityFixture(true, true);

    visibility.change(true);

    expect(recover).not.toHaveBeenCalled();
  });

  it("recovers transport before lazy camera consent on foreground", () => {
    const { container, visibility, recover } = createVisibilityFixture(true, true);
    const recoverConnection = vi
      .spyOn(container, "recoverConnection")
      .mockImplementation(() => undefined);

    visibility.change(true);

    expect({
      connections: recoverConnection.mock.calls.length,
      cameraRequests: recover.mock.calls.length,
    }).toEqual({ connections: 1, cameraRequests: 0 });
  });

  it("still recovers a lazy camera after the user has enabled it", () => {
    const { container, visibility, recover } = createVisibilityFixture(true, true);
    vi.spyOn(getInternals(container).visuals, "isUserMediaLoaded").mockReturnValue(true);

    visibility.change(true);

    expect(recover).toHaveBeenCalledExactlyOnceWith();
  });

  it("leaves automatic lifecycle handling disabled when configured", () => {
    const { visibility, pause, recover } = createVisibilityFixture(false);

    visibility.change(false);
    visibility.change(true);

    expect({
      pauses: pause.mock.calls.length,
      recoveries: recover.mock.calls.length,
    }).toEqual({ pauses: 0, recoveries: 0 });
  });

  it("keeps Space inside its client and lets interactive controls handle it", () => {
    document.body.innerHTML = `
      <button id="host-button">Host button</button>
      <select id="host-select"><option>Host option</option></select>
      <div id="first-client">
        <button id="client-button">Client button</button>
        <select id="client-select"><option>Client option</option></select>
        <div id="first-area"></div>
      </div>
      <div id="second-client"><div id="second-area"></div></div>
    `;
    const first = buildKeyboardClient("first-client");
    const second = buildKeyboardClient("second-client");
    const hostButton = document.querySelector("#host-button");
    const hostSelect = document.querySelector("#host-select");
    const clientButton = document.querySelector("#client-button");
    const clientSelect = document.querySelector("#client-select");
    const firstArea = document.querySelector("#first-area");
    const secondArea = document.querySelector("#second-area");

    if (
      !hostButton ||
      !hostSelect ||
      !clientButton ||
      !clientSelect ||
      !firstArea ||
      !secondArea
    ) {
      throw new Error("Missing Space shortcut test elements");
    }

    const hostButtonEvent = createSpaceKeyEvent();
    const hostSelectEvent = createSpaceKeyEvent();
    const clientButtonEvent = createSpaceKeyEvent();
    const clientSelectEvent = createSpaceKeyEvent();
    const firstClientEvent = createSpaceKeyEvent();
    const secondClientEvent = createSpaceKeyEvent();

    hostButton.dispatchEvent(hostButtonEvent);
    hostSelect.dispatchEvent(hostSelectEvent);
    clientButton.dispatchEvent(clientButtonEvent);
    clientSelect.dispatchEvent(clientSelectEvent);
    firstArea.dispatchEvent(firstClientEvent);
    secondArea.dispatchEvent(secondClientEvent);

    expect({
      prevented: [
        hostButtonEvent.defaultPrevented,
        hostSelectEvent.defaultPrevented,
        clientButtonEvent.defaultPrevented,
        clientSelectEvent.defaultPrevented,
        firstClientEvent.defaultPrevented,
        secondClientEvent.defaultPrevented,
      ],
      firstClientShortcuts: first.pauseOrResume.mock.calls.length,
      secondClientShortcuts: second.pauseOrResume.mock.calls.length,
    }).toEqual({
      prevented: [false, false, false, false, true, true],
      firstClientShortcuts: 1,
      secondClientShortcuts: 1,
    });
  });

  it("ignores handled, repeated, and modified Space key events", () => {
    document.body.innerHTML = `<div id="keyboard-client"><div id="keyboard-area"></div></div>`;
    const { pauseOrResume } = buildKeyboardClient("keyboard-client");
    const area = document.querySelector("#keyboard-area");

    if (!area) {
      throw new Error("Missing Space shortcut test area");
    }

    const alreadyHandled = createSpaceKeyEvent();
    const repeated = createSpaceKeyEvent({ repeat: true });
    const modifiedEvents = [
      createSpaceKeyEvent({ altKey: true }),
      createSpaceKeyEvent({ ctrlKey: true }),
      createSpaceKeyEvent({ metaKey: true }),
      createSpaceKeyEvent({ shiftKey: true }),
    ];

    area.addEventListener("keydown", (event) => event.preventDefault(), { once: true });

    for (const event of [alreadyHandled, repeated, ...modifiedEvents]) {
      area.dispatchEvent(event);
    }

    expect({
      defaultPrevented: [
        alreadyHandled.defaultPrevented,
        repeated.defaultPrevented,
        ...modifiedEvents.map((event) => event.defaultPrevented),
      ],
      shortcuts: pauseOrResume.mock.calls.length,
    }).toEqual({
      defaultPrevented: [true, false, false, false, false, false],
      shortcuts: 0,
    });
  });

  it("keeps the Space shortcut action when pausing is disabled", () => {
    document.body.innerHTML = `<div id="keyboard-client"><div id="keyboard-area"></div></div>`;
    const { recordOrStop } = buildKeyboardClient("keyboard-client", false);
    const area = document.querySelector("#keyboard-area");

    if (!area) {
      throw new Error("Missing Space shortcut test area");
    }

    const event = createSpaceKeyEvent();
    area.dispatchEvent(event);

    expect({
      defaultPrevented: event.defaultPrevented,
      recordOrStop: recordOrStop.mock.calls.length,
    }).toEqual({ defaultPrevented: true, recordOrStop: 1 });
  });

  it("removes the visibility listener when unloaded", () => {
    const addEventListener = vi.spyOn(document, "addEventListener");
    const removeEventListener = vi.spyOn(document, "removeEventListener");
    const { container } = createVisibilityFixture();
    const listener = addEventListener.mock.calls.find(
      ([type]) => type === "visibilitychange",
    )?.[1];

    container.unload();

    expect(removeEventListener).toHaveBeenCalledWith("visibilitychange", listener);
  });

  it("submits captured frame dimensions rather than stopped-media or viewport dimensions", async () => {
    const container = new Container(mergeWithDefaultOptions());
    const internals = getInternals(container);
    internals.form = { transformFormData: (inputs) => ({ ...inputs }) };
    vi.spyOn(internals.visuals, "getRecordingDimensions").mockReturnValue({
      width: 320,
      height: 240,
    });
    vi.spyOn(internals.visuals, "getRecorderWidth").mockReturnValue({
      unit: "px",
      value: 320,
    });
    vi.spyOn(internals.visuals, "getRecorderHeight").mockReturnValue({
      unit: "px",
      value: 863,
    });
    const post = vi.spyOn(internals.resource, "post").mockResolvedValue({});

    await internals.submitVideomail({}, FormMethod.POST);

    expect(post.mock.calls[0]?.[0]).toMatchObject({ width: 320, height: 240 });
  });

  it("rejects submission when no captured dimensions are available", async () => {
    const container = new Container(mergeWithDefaultOptions());
    const internals = getInternals(container);
    internals.form = { transformFormData: (inputs) => ({ ...inputs }) };

    await expect(internals.submitVideomail({}, FormMethod.POST)).rejects.toThrow(
      "Recorded frame dimensions are missing.",
    );
  });

  it("submits the host form after Videomail and includes metadata when enabled", async () => {
    const container = new Container(
      mergeWithDefaultOptions({ submitWithVideomail: true }),
    );
    const internals = getInternals(container);
    const videomail = { alias: "video-alias" };
    const response = { body: { videomail } };
    const requestOrder: string[] = [];
    const submitVideomail = vi
      .spyOn(internals, "submitVideomail")
      .mockImplementation(() => {
        requestOrder.push("videomail");
        return Promise.resolve(response);
      });
    const submitHostForm = vi.spyOn(internals.resource, "form").mockImplementation(() => {
      requestOrder.push("host");
      return Promise.resolve({});
    });
    const formData = {
      [internals.options.selectors.keyInputName]: "video-key",
      email: "ada@example.com",
    };

    await container.submitAll(formData, FormMethod.POST, "/contact", true);

    expect({
      videoRequest: submitVideomail.mock.calls[0],
      hostRequest: submitHostForm.mock.calls[0],
      requestOrder,
    }).toEqual({
      videoRequest: [formData, FormMethod.POST],
      hostRequest: [{ ...formData, videomail }, "/contact"],
      requestOrder: ["videomail", "host"],
    });
  });

  it("displays an HTML host form reply using its Content-Type header", async () => {
    const container = new Container(mergeWithDefaultOptions());
    const html = "<h1>Thanks!</h1>";
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(html, { headers: { "Content-Type": "Text/HTML; charset=utf-8" } }),
    );

    await container.submitAll({}, FormMethod.POST, "/contact", true);

    expect(document.body.innerHTML).toBe(html);
  });

  it("leaves host-form submission to integrations when auto-submission is disabled", async () => {
    const container = new Container(
      mergeWithDefaultOptions({ enableAutoSubmission: false }),
    );
    const internals = getInternals(container);
    vi.spyOn(internals, "submitVideomail").mockResolvedValue({
      body: { videomail: { alias: "video-alias" } },
    });
    const submitHostForm = vi.spyOn(internals.resource, "form").mockResolvedValue({});

    await container.submitAll(
      { [internals.options.selectors.keyInputName]: "video-key" },
      FormMethod.POST,
      "/contact",
      true,
    );

    expect(submitHostForm).not.toHaveBeenCalled();
  });

  // A videomail never goes without its video 🎥
  it.each([
    { recorder: "shown", hidden: false, blocked: false },
    { recorder: "hidden, but blocked by the browser", hidden: true, blocked: true },
  ])(
    "never submits without a video while the recorder is $recorder",
    async ({ hidden, blocked }) => {
      const container = new Container(mergeWithDefaultOptions());
      const internals = getInternals(container);
      vi.spyOn(internals.visuals, "isHidden").mockReturnValue(hidden);
      vi.spyOn(internals.visuals, "isSocketBlockedInBrowser").mockReturnValue(blocked);
      const submitForm = vi.spyOn(internals.resource, "form").mockResolvedValue({});

      await container.submitAll({ subject: "Hello" }, FormMethod.POST, "/contact", true);

      expect(submitForm).not.toHaveBeenCalled();
    },
  );

  it("does not submit a second request without an explicit host action", async () => {
    const container = new Container(mergeWithDefaultOptions());
    const internals = getInternals(container);
    vi.spyOn(internals, "submitVideomail").mockResolvedValue({
      body: { videomail: { alias: "video-alias" } },
    });
    const submitHostForm = vi.spyOn(internals.resource, "form").mockResolvedValue({});

    await container.submitAll(
      { [internals.options.selectors.keyInputName]: "video-key" },
      FormMethod.POST,
      internals.options.apiUrl,
    );

    expect(submitHostForm).not.toHaveBeenCalled();
  });

  it("retries a failed host submission without resubmitting Videomail", async () => {
    const container = new Container(mergeWithDefaultOptions());
    const internals = getInternals(container);
    const submitVideomail = vi.spyOn(internals, "submitVideomail").mockResolvedValue({
      body: { videomail: { alias: "video-alias" } },
    });
    const submitHostForm = vi
      .spyOn(internals.resource, "form")
      .mockRejectedValueOnce(new Error("Host unavailable"))
      .mockResolvedValueOnce({});
    const error = vi.fn();
    container.on("ERROR", error);
    const formData = {
      [internals.options.selectors.keyInputName]: "video-key",
    };

    await container.submitAll(formData, FormMethod.POST, "/contact", true);
    await container.submitAll(formData, FormMethod.POST, "/contact", true);

    expect({
      videoRequests: submitVideomail.mock.calls.length,
      hostRequests: submitHostForm.mock.calls.length,
      errors: error.mock.calls.length,
    }).toEqual({ videoRequests: 1, hostRequests: 2, errors: 1 });
  });

  it("restores the form for a UI retry and reuses the uploaded video", async () => {
    const { container, formElement, submitButton, submitAll } =
      buildExternalSubmitFixture();
    submitAll.mockRestore();

    const internals = getInternals(container);
    const logError = vi
      .spyOn(internals.options.logger, "error")
      .mockImplementation(() => undefined);
    const subject = formElement.querySelector<HTMLInputElement>("[name='subject']");
    const lockedInput = document.createElement("input");
    lockedInput.name = "locked";
    lockedInput.disabled = true;
    formElement.appendChild(lockedInput);

    if (!subject) {
      throw new Error("Missing subject input");
    }

    const keyInput = formElement.querySelector<HTMLInputElement>(
      `[name='${internals.options.selectors.keyInputName}']`,
    );

    if (!keyInput) {
      throw new Error("Missing Videomail key input");
    }

    keyInput.value = "video-key";

    const submitVideomail = vi.spyOn(internals, "submitVideomail").mockResolvedValue({
      body: { videomail: { alias: "video-alias" } },
    });
    const submitHostForm = vi
      .spyOn(internals.resource, "form")
      .mockRejectedValueOnce(new Error("Host unavailable"))
      .mockResolvedValueOnce({});
    const error = vi.fn();
    container.on("ERROR", error);

    submitButton.click();
    await vi.waitFor(() => {
      if (submitHostForm.mock.calls.length !== 1) {
        throw new Error("Expected the first host request to settle");
      }
    });

    const firstFailureState = {
      submitEnabled: !submitButton.disabled,
      subjectEnabled: !subject.disabled,
      subjectValue: subject.value,
      lockedInputDisabled: lockedInput.disabled,
      recoverable: error.mock.calls[0]?.[0].recoverable,
    };

    subject.value = "Edited for retry";
    submitButton.click();
    await vi.waitFor(() => {
      if (submitHostForm.mock.calls.length !== 2) {
        throw new Error("Expected the host retry request to settle");
      }
    });

    expect({
      firstFailureState,
      videoRequests: submitVideomail.mock.calls.length,
      retriedSubject: submitHostForm.mock.calls[1]?.[0].subject,
      loggedErrors: logError.mock.calls,
    }).toEqual({
      firstFailureState: {
        submitEnabled: true,
        subjectEnabled: true,
        subjectValue: "Hello",
        lockedInputDisabled: true,
        recoverable: true,
      },
      videoRequests: 1,
      retriedSubject: "Edited for retry",
      loggedErrors: [
        [expect.stringContaining("VideomailError: Host unavailable")],
        [expect.stringContaining("Error: Host unavailable")],
      ],
    });
  });

  it("starts unbuilt without a container element", () => {
    const container = new Container(mergeWithDefaultOptions());

    expect([container.isBuilt(), container.hasElement()]).toEqual([false, false]);
  });

  it("builds a container element", () => {
    const container = new Container(mergeWithDefaultOptions());

    const element = container.build();

    expect(element?.classList.contains("videomail")).toBe(true);
  });

  it("reports a built state after building", () => {
    const container = new Container(mergeWithDefaultOptions());

    container.build();

    expect(container.isBuilt()).toBe(true);
  });

  it("builds button and visual children", () => {
    const container = new Container(mergeWithDefaultOptions());

    const element = container.build();

    expect(element?.querySelectorAll(".buttons, .visuals")).toHaveLength(2);
  });

  it("discovers a parent form", () => {
    document.body.innerHTML = `<form><div id="videomail-target"></div><button type="submit">Send</button></form>`;
    const options = mergeWithDefaultOptions({
      selectors: { containerId: "videomail-target" },
    });
    const container = new Container(options);

    container.build();

    expect(container.hasForm()).toBe(true);
  });

  it("associates an external submit input with its host form", () => {
    const { formElement, submitButton } = buildExternalSubmitFixture();

    expect(submitButton.form).toBe(formElement);
  });

  it("keeps recorder controls out of implicit form submission", () => {
    const { formElement } = buildExternalSubmitFixture();

    expect(
      Array.from(formElement.querySelectorAll("button")).every(
        (button) => button.type === "button",
      ),
    ).toBe(true);
  });

  it("keeps Record locked until the camera is ready when the form unlocks", () => {
    const { container, formElement } = buildExternalSubmitFixture();
    // A finished submission locks every control in the form, the recorder's too.
    for (const control of formElement.elements) {
      control.setAttribute("disabled", "disabled");
    }

    // Starting over unlocks the form again, long before the camera is back.
    container.enableForm(true);

    expect([
      formElement.querySelector<HTMLInputElement>('input[name="subject"]')?.disabled,
      formElement.querySelector<HTMLButtonElement>(".record")?.disabled,
    ]).toEqual([false, true]);
  });

  it.each([
    ["input", `<input id="external-submit" type="button" value="Submit">`],
    ["button", `<button id="external-submit" type="button">Submit</button>`],
  ])("submits the host form from an external %s click", (_name, markup) => {
    const { submitButton, submitAll } = buildExternalSubmitFixture("someForm", markup);

    submitButton.click();

    expect(submitAll).toHaveBeenCalledWith(
      {
        from: "signer@example.test",
        subject: "Hello",
        videomail_key: "",
      },
      "post",
      "/contact",
      true,
    );
  });

  it("supports requestSubmit before automatic validation with the external submit control", () => {
    const { container, formElement, submitButton, submitAll } =
      buildExternalSubmitFixture();
    const validate = vi.spyOn(container, "validate");

    formElement.requestSubmit(submitButton);

    expect({
      submissions: submitAll.mock.calls.length,
      validations: validate.mock.calls.length,
    }).toEqual({ submissions: 1, validations: 0 });
  });

  it("allows manual submission without a validation result when automatic validation is disabled", async () => {
    const { container, submitAll } = buildExternalSubmitFixture();

    await container.submit();

    expect(submitAll).toHaveBeenCalledOnce();
  });

  it("still requires validation before manual submission when automatic validation is enabled", async () => {
    const { container, submitAll } = buildExternalSubmitFixture(
      "someForm",
      undefined,
      true,
    );

    await container.submit();

    expect(submitAll).not.toHaveBeenCalled();
  });

  it("blocks overlapping manual submissions when automatic validation is disabled", async () => {
    const { container, submitAll } = buildExternalSubmitFixture();
    const pendingSubmission = Promise.withResolvers<undefined>();
    submitAll.mockReturnValueOnce(pendingSubmission.promise);

    const firstSubmission = container.submit();
    const secondSubmission = container.submit();
    pendingSubmission.resolve(undefined);
    await Promise.all([firstSubmission, secondSubmission]);

    expect(submitAll).toHaveBeenCalledOnce();
  });

  it("preserves existing host click and submit handlers", () => {
    const { container, formElement, submitButton, submitAll } =
      buildExternalSubmitFixture();
    const hostClick = vi.fn();
    const hostSubmit = vi.fn();
    submitButton.onclick = hostClick;
    formElement.onsubmit = hostSubmit;
    container.build();
    submitButton.disabled = false;

    submitButton.click();

    expect({
      clicks: hostClick.mock.calls.length,
      submits: hostSubmit.mock.calls.length,
      requests: submitAll.mock.calls.length,
    }).toEqual({ clicks: 1, submits: 1, requests: 1 });
  });

  it("honors cancelled external button clicks", () => {
    const { submitButton, submitAll } = buildExternalSubmitFixture();
    submitButton.onclick = (event) => {
      event.preventDefault();
    };

    submitButton.click();

    expect(submitAll).not.toHaveBeenCalled();
  });

  it("preserves native validation for the external submit control", () => {
    const { formElement, submitButton, submitAll } = buildExternalSubmitFixture();
    const sender = formElement.querySelector<HTMLInputElement>("[name='from']");
    if (sender) {
      sender.value = "";
    }

    submitButton.click();

    expect(submitAll).not.toHaveBeenCalled();
  });

  it("blocks overlapping requests from the external submit control", async () => {
    const { submitButton, submitAll } = buildExternalSubmitFixture();
    const pendingSubmission = Promise.withResolvers<undefined>();
    submitAll.mockReturnValueOnce(pendingSubmission.promise);

    submitButton.click();
    submitButton.click();
    pendingSubmission.resolve(undefined);
    await pendingSubmission.promise;

    expect(submitAll).toHaveBeenCalledOnce();
  });

  it("associates an external control when the form has no ID", () => {
    const { formElement, submitButton } = buildExternalSubmitFixture("");

    expect(submitButton.form).toBe(formElement);
  });

  it("keeps the association stable across repeated builds", () => {
    const { container, formElement, submitButton } = buildExternalSubmitFixture("");
    const formId = formElement.id;

    container.build();

    expect({ id: formElement.id, owner: submitButton.form }).toEqual({
      id: formId,
      owner: formElement,
    });
  });

  it("restores the external control's original association on unload", () => {
    const { container, submitButton } = buildExternalSubmitFixture(
      "someForm",
      `<input id="external-submit" type="button" value="Submit" form="other-form">`,
    );

    container.unload();

    expect(submitButton.getAttribute("form")).toBe("other-form");
  });

  it("preserves an existing correct association on unload", () => {
    const { container, submitButton } = buildExternalSubmitFixture(
      "someForm",
      `<input id="external-submit" type="button" value="Submit" form="someForm">`,
    );

    container.unload();

    expect(submitButton.getAttribute("form")).toBe("someForm");
  });

  it("removes a generated form ID and association on unload", () => {
    const { container, formElement, submitButton } = buildExternalSubmitFixture("");

    container.unload();

    expect({
      formId: formElement.getAttribute("id"),
      association: submitButton.getAttribute("form"),
    }).toEqual({ formId: null, association: null });
  });

  it("preserves the host form ID on unload", () => {
    const { container, formElement } = buildExternalSubmitFixture();

    container.unload();

    expect(formElement.id).toBe("someForm");
  });

  it("removes the client submit listener on unload", () => {
    const { container, formElement, submitAll } = buildExternalSubmitFixture();
    container.unload();

    const nativeSubmissionAllowed = formElement.dispatchEvent(
      new SubmitEvent("submit", { bubbles: true, cancelable: true }),
    );

    expect({ nativeSubmissionAllowed, requests: submitAll.mock.calls.length }).toEqual({
      nativeSubmissionAllowed: true,
      requests: 0,
    });
  });

  it("reconnects an external submit control after unloading and rebuilding", () => {
    const { container, submitButton, submitAll } = buildExternalSubmitFixture("");
    container.unload();
    container.build();
    submitButton.disabled = false;

    submitButton.click();

    expect(submitAll).toHaveBeenCalledOnce();
  });

  it("queries inside the built container", () => {
    const container = new Container(mergeWithDefaultOptions());
    container.build();

    expect(container.querySelector(".visuals")).not.toBeNull();
  });

  it("appends children to the built container", () => {
    const container = new Container(mergeWithDefaultOptions());
    const child = document.createElement("p");
    const element = container.build();

    container.appendChild(child);

    expect(child.parentElement).toBe(element);
  });

  it("identifies an element outside the container", () => {
    const container = new Container(mergeWithDefaultOptions());
    const outside = document.createElement("p");
    container.build();

    expect(container.isOutsideElementOf(outside)).toBe(true);
  });

  it("adds a waiting class to the document", () => {
    const container = new Container(mergeWithDefaultOptions());

    container.beginWaiting();

    expect(document.documentElement.classList.contains("wait")).toBe(true);
  });

  it("removes the document waiting class", () => {
    const container = new Container(mergeWithDefaultOptions());
    container.beginWaiting();

    container.endWaiting();

    expect(document.documentElement.classList.contains("wait")).toBe(false);
  });

  it("limits width to the built container", () => {
    const container = new Container(mergeWithDefaultOptions());
    const element = container.build();
    if (!element) {
      throw new Error("Expected a built container element");
    }
    const rect = {
      bottom: 0,
      height: 0,
      left: 0,
      right: 320,
      top: 0,
      width: 320,
      x: 0,
      y: 0,
      toJSON: () => undefined,
    };
    const rectMock = vi.spyOn(element, "getBoundingClientRect").mockReturnValue(rect);

    const dimension = container.limitWidth(640);
    rectMock.mockRestore();

    expect(dimension).toEqual({ unit: "px", value: 320 });
  });

  it("returns valid before it is built", () => {
    const container = new Container(mergeWithDefaultOptions());

    expect(container.validate()).toBe(true);
  });

  it("emits the name of the field being validated", () => {
    const container = new Container(mergeWithDefaultOptions());
    const listener = vi.fn();
    const input = document.createElement("input");
    input.name = "subject";
    const event = new Event("input");
    container.build();
    container.on("VALIDATING", listener);
    input.dispatchEvent(event);

    container.validate(event, true);

    expect(listener).toHaveBeenCalledWith({ targetName: "subject" });
  });

  it("validates a replay even after the live camera has been released", () => {
    const { container } = buildExternalSubmitFixture("", undefined, true);
    const { visuals } = getInternals(container);
    vi.spyOn(visuals, "isConnected").mockReturnValue(true);
    vi.spyOn(visuals, "isUserMediaLoaded").mockReturnValue(false);
    vi.spyOn(visuals, "isReplayShown").mockReturnValue(true);
    const valid = vi.fn();
    container.on("VALID", valid);

    container.validate();

    expect(valid).toHaveBeenCalledOnce();
  });

  // Its notice leaves the form usable, so validation has to keep Submit disabled.
  it("keeps a video required while the browser blocks the recorder's WebSocket", () => {
    const { container } = buildExternalSubmitFixture("", undefined, true);
    vi.spyOn(getInternals(container).visuals, "isSocketBlockedInBrowser").mockReturnValue(
      true,
    );
    const invalid = vi.fn();
    container.on("INVALID", invalid);

    container.validate();

    expect(invalid).toHaveBeenCalledWith(
      expect.objectContaining({ whyInvalid: "Don't forget to record a video 😉" }),
    );
  });

  /*
   * Failures like a crawler notice or "Unable to connect" leave the form usable, while
   * neither camera nor connection is ready. Only a host hiding the recorder goes text-only.
   */
  it.each([
    { recorder: "shown", hidden: false, asksForVideo: true },
    { recorder: "hidden by the host", hidden: true, asksForVideo: false },
  ])(
    "asks for a video while the recorder is $recorder, camera or not",
    ({ hidden, asksForVideo }) => {
      const { container } = buildExternalSubmitFixture("", undefined, true);
      const { visuals } = getInternals(container);
      vi.spyOn(visuals, "isHidden").mockReturnValue(hidden);
      vi.spyOn(visuals, "isConnected").mockReturnValue(false);
      vi.spyOn(visuals, "isUserMediaLoaded").mockReturnValue(false);
      const invalid = vi.fn();
      container.on("INVALID", invalid);

      container.validate();

      expect(
        invalid.mock.calls.some(
          ([params]) => params?.whyInvalid === "Don't forget to record a video 😉",
        ),
      ).toBe(asksForVideo);
    },
  );

  it("emits the audio-enabling event", () => {
    const container = new Container(mergeWithDefaultOptions());
    const listener = vi.fn();
    container.on("ENABLING_AUDIO", listener);

    container.enableAudio();

    expect(listener).toHaveBeenCalledOnce();
  });

  it("delegates recording to visuals", () => {
    const container = new Container(mergeWithDefaultOptions());
    const record = vi
      .spyOn(getInternals(container).visuals, "record")
      .mockImplementation(() => undefined);

    container.record();

    expect(record).toHaveBeenCalledOnce();
  });

  it("shows the container without starting recorder work when visuals are stubbed", () => {
    const container = new Container(mergeWithDefaultOptions());
    const element = container.build();
    vi.spyOn(getInternals(container).visuals, "show").mockImplementation(() => undefined);

    const shown = container.show();

    expect(shown).toBe(element);
  });

  it("returns to an unbuilt state when unloaded", () => {
    const container = new Container(mergeWithDefaultOptions());
    container.build();

    container.unload();

    expect(container.isBuilt()).toBe(false);
  });

  describe("when something goes wrong", () => {
    beforeEach(() => {
      vi.clearAllMocks();
    });

    it("shows and reports an unexpected exception", () => {
      const container = new Container(mergeWithDefaultOptions());
      container.build();
      const logError = vi
        .spyOn(getInternals(container).options.logger, "error")
        .mockImplementation(() => undefined);
      const report = vi
        .spyOn(Resource.prototype, "reportError")
        .mockResolvedValue(undefined);
      report.mockClear();

      getInternals(container).emit("ERROR", { exc: new Error("Unexpected glitch") });

      expect({
        notice: container.querySelector(".notifierMessage")?.textContent,
        reports: report.mock.calls.length,
        loggedErrors: logError.mock.calls,
      }).toEqual({
        notice: "☹ Unexpected glitch",
        reports: 1,
        loggedErrors: [
          [expect.stringContaining("VideomailError: Unexpected glitch")],
          [expect.stringContaining("Error: Unexpected glitch")],
        ],
      });
    });

    it("registers its listeners once, even when building keeps failing", () => {
      document.body.innerHTML = `<div id="notAForm"></div><div id="videomail"></div>`;
      const options = mergeWithDefaultOptions({
        selectors: { containerId: "videomail", formId: "notAForm" },
      });
      const container = new Container(options);
      const logError = vi
        .spyOn(options.logger, "error")
        .mockImplementation(() => undefined);
      const warn = vi.spyOn(options.logger, "warn").mockImplementation(() => undefined);

      container.build();
      container.build();
      container.build();

      const message = "HTML element with ID notAForm is not a form.";
      expect({
        listeners: getInternals(container).emitter.events.ERROR?.length,
        loggedErrors: logError.mock.calls,
        warnings: warn.mock.calls,
      }).toEqual({
        listeners: 1,
        loggedErrors: Array.from({ length: 3 }, () => [
          [expect.stringContaining(`VideomailError: ${message}`)],
          [expect.stringContaining(`Error: ${message}`)],
        ]).flat(),
        warnings: [[`Unable to show message ${message} because notifyElement is empty`]],
      });
    });

    describe("when the browser comes back online", () => {
      // A built container with its errors kept quiet and its recorder's reconnect watched.
      function createOnlineFixture() {
        const options = mergeWithDefaultOptions({ reportErrors: false });
        const container = new Container(options);
        container.build();
        visibilityContainers.add(container);
        vi.spyOn(options.logger, "error").mockImplementation(() => undefined);
        const reconnect = vi
          .spyOn(getInternals(container).visuals.getRecorder(), "recoverConnection")
          .mockImplementation(() => undefined);

        return { container, options, reconnect };
      }

      it("reconnects after a connection problem", () => {
        const { container, options, reconnect } = createOnlineFixture();
        const err = createError({
          message: "Unable to connect to the server",
          classList: [VideomailError.CONNECTION_PROBLEM],
          options,
        });
        getInternals(container).emit("ERROR", { err, recoverable: true });

        window.dispatchEvent(new Event("online"));

        expect(reconnect).toHaveBeenCalledOnce();
      });

      it("leaves other errors alone", () => {
        const { container, options, reconnect } = createOnlineFixture();
        const err = createError({ message: "Permission denied", options });
        getInternals(container).emit("ERROR", { err });

        window.dispatchEvent(new Event("online"));

        expect(reconnect).not.toHaveBeenCalled();
      });
    });
  });

  describe("isDirty()", () => {
    // A built recorder inside a host form, as isDirty() only matters with a form to send.
    function buildFormContainer() {
      document.body.innerHTML = `<form><div id="videomail-target"></div></form>`;
      const container = new Container(
        mergeWithDefaultOptions({ selectors: { containerId: "videomail-target" } }),
      );
      container.build();
      visibilityContainers.add(container);

      return container;
    }

    it("stays clean while nothing got recorded", () => {
      const container = buildFormContainer();

      expect(container.isDirty()).toBe(false);
    });

    // Recording, or encoding after Stop: leaving now would lose the take.
    it("counts a take that is still in progress", () => {
      const container = buildFormContainer();
      vi.spyOn(
        getInternals(container).visuals.getRecorder(),
        "hasTakeInProgress",
      ).mockReturnValue(true);

      expect(container.isDirty()).toBe(true);
    });
  });
});
