import type { StorybookConfig } from "storybook-html-rsbuild";

const config: StorybookConfig = {
  stories: ["../src/**/*.stories.@(js|jsx|mjs|ts|tsx)"],
  storySorts: [{ order: ["Record", "*", "Error Handling"] }],
  addons: [
    "@storybook/addon-links",
    "@storybook/addon-a11y",
    "@chromatic-com/storybook",
    "@storybook/addon-docs",
    "msw-storybook-addon",
  ],
  framework: {
    name: "storybook-html-rsbuild",
    options: {
      builder: {
        rsbuildConfigPath: ".storybook/rslib.config.ts",
        lazyCompilation: false,
      },
    },
  },
  core: {
    disableTelemetry: true,
    disableWhatsNewNotifications: true,
  },
  staticDirs: ["./public"],
  // Useful trick to alter HTTP header if needed
  // rsbuildFinal: (config) => {
  //   if (config.server) {
  //     config.server.headers = { "permissions-policy": "microphone=(), camera=()" };
  //   }

  //   return config;
  // },
};

export default config;
