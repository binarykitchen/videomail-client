import Resource from "../api/http/Resource";

// jsdom has no media playback, so stub pause() for tests.
HTMLMediaElement.prototype.pause = vi.fn();

beforeEach(() => {
  vi.spyOn(Resource.prototype, "reportError").mockResolvedValue(undefined);
});
