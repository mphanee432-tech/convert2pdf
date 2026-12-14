import root from "../../playwright.config.js";

export default { ...root, testDir: ".", testMatch: "docx.spec.js" };
