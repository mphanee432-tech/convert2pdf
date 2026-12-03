import rootConfig from "../../playwright.config.js";
export default {
  ...rootConfig,
  testDir: ".",
  testMatch: "pdf-print.spec.js",
  outputDir: "../../test-results/poc-05",
};
