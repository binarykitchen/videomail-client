import type { Config } from "release-it";

const config: Config = {
  // TODO Consider later once all is stable
  // github: {
  //   release: true,
  // }
  /*
   * Push a plain version tag to trigger .github/workflows/publish.yml.
   * That workflow publishes the package after CI passes.
   */
  npm: {
    publish: false,
  },
  hooks: {
    // GitHub workflow uses the same quality checks, but to trap human errors,
    // let us run them locally first. Otherwise we would be wasting git tags.
    "after:init": "npm run quality",
  },
};

export default config;
