import type { Config } from "release-it";

const config: Config = {
  // TODO Consider later once all is stable
  // github: {
  //   release: true,
  // }
  // https://github.com/release-it/release-it/tree/main?tab=readme-ov-file#hooks
  hooks: {
    "after:init": [
      "node --run prettier",
      "node --run lint",
      "node --run types",
      "node --run audit",
      "node --run test",
    ],
    // Check the packed exports and types before the release goes out, like CI does.
    "after:bump": ["node --run build:prod", "node --run lint:package"],
  },
};

export default config;
