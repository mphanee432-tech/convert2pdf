import { defineConfig } from "wxt";
export default defineConfig({
  modules: ["@wxt-dev/module-react"],
  manifest: { name: "GPT to PDF", permissions: ["activeTab", "scripting"] },
});
