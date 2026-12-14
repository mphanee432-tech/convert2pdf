import { defineConfig } from "wxt";

const ICONS = {
  16: "icon/16.png",
  32: "icon/32.png",
  48: "icon/48.png",
  128: "icon/128.png",
};

export default defineConfig({
  modules: ["@wxt-dev/module-react"],
  manifest: {
    name: "GPT to PDF — BETA",
    permissions: ["activeTab", "scripting"],
    icons: ICONS,
    action: {
      default_icon: ICONS,
    },
  },
});
