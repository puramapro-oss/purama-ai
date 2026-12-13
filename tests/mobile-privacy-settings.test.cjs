const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const { chromium } = require("@playwright/test");
const ts = require("typescript");

const source = readFileSync(path.join(__dirname, "../mobile/app/(tabs)/settings.tsx"), "utf8");
const component = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.React },
}).outputText;
const policyUrl = "https://purama-ai.purama.dev/politique-de-confidentialite";
const webRouter = readFileSync(path.join(__dirname, "../src/App.tsx"), "utf8");

async function mount(page, os, fail) {
  await page.setContent('<div id="root"></div>');
  for (const [pkg, file] of [["react", "react.production.min.js"], ["react-dom", "react-dom.production.min.js"]]) {
    await page.addScriptTag({ path: path.join(path.dirname(require.resolve(pkg + "/package.json")), "umd", file) });
  }
  await page.evaluate(({ component, os, fail }) => {
    window.calls = [];
    window.fail = fail;
    const el = React.createElement;
    const box = ({ children }) => el("div", {}, children);
    const bridge = async (destination) => {
      window.calls.push(destination);
      if (window.fail) throw new Error("Unavailable");
    };
    const native = {
      Platform: { OS: os },
      Linking: { openSettings: () => bridge("settings"), openURL: bridge },
      View: box,
      ScrollView: box,
      Text: ({ children, accessibilityRole }) => el("span", { role: accessibilityRole }, children),
      TouchableOpacity: ({ children, onPress, testID }) =>
        el("button", { onClick: onPress, "data-testid": testID }, children),
    };
    const dependencies = {
      react: React, "react-native": native,
      "react-native-safe-area-context": { SafeAreaView: box }, "expo-router": { router: { push: (destination) => { window.calls.push(destination); } } },
      "@expo/vector-icons": { Ionicons: () => null }, "@/hooks/useAuth": { useAuth: () => ({}) },
      "@/components/ui/GlassCard": { GlassCard: box }, "@/components/ui/Badge": { Badge: () => null },
      "@/components/ui/Button": { Button: ({ title, onPress, testID }) => el("button", { onClick: onPress, "data-testid": testID }, title) },
    };
    const exports = {};
    new Function("exports", "require", "React", component)(exports, (name) => dependencies[name], React);
    ReactDOM.createRoot(document.getElementById("root")).render(el(exports.default));
  }, { component, os, fail });
}

test("privacy actions in the mobile settings component", async (t) => {
  const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH });
  t.after(() => browser.close());
  for (const os of ["ios", "android", "web", "windows"]) {
    await t.test("permissions on " + os, async () => {
      const page = await browser.newPage();
      try {
        await mount(page, os, true);
        const action = page.getByTestId("settings-device-permissions");
        await action.click();
        const help = page.getByRole("alert");
        await help.waitFor();
        const native = os === "ios" || os === "android";
        const expected = { ios: /Réglages/, android: /Paramètres/, web: /navigateur/, windows: /système/ };
        assert.match(await help.textContent(), expected[os]);
        assert.deepEqual(await page.evaluate(() => calls), native ? ["settings"] : []);
        if (native) {
          await page.evaluate(() => { window.fail = false; });
          await action.click();
          await help.waitFor({ state: "detached" });
          assert.deepEqual(await page.evaluate(() => calls), ["settings", "settings"]);
        }
      } finally {
        await page.close();
      }
    });
  }
  await t.test("privacy policy destination and recovery", async () => {
    const page = await browser.newPage();
    try {
      await mount(page, "web", true);
      const policy = page.getByTestId("settings-privacy");
      await policy.click();
      const error = page.getByRole("alert");
      await error.waitFor();
      assert.match(await error.textContent(), /Impossible/);
      assert.deepEqual(await page.evaluate(() => calls), [policyUrl]);
      assert.ok(webRouter.includes('path="' + new URL(policyUrl).pathname + '"'));
      await page.evaluate(() => { window.fail = false; });
      await policy.click();
      await error.waitFor({ state: "detached" });
      assert.deepEqual(await page.evaluate(() => calls), [policyUrl, policyUrl]);
    } finally {
      await page.close();
    }
  });
});

test("remaining mobile settings open their existing web destinations and handle failure", async (t) => {
  const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH });
  t.after(() => browser.close());
  const routes = {
    parrainage: "/parrainage", concours: "/concours", tirage: "/dashboard/tirage",
    boutique: "/dashboard/boutique", ecosystem: "/ecosystem", aide: "/dashboard/aide",
    notifications: "/notification-settings", legal: "/mentions-legales",
  };
  for (const [id, route] of Object.entries(routes)) {
    await t.test(id, async () => {
      assert.ok(webRouter.includes('path="' + route + '"'));
      const page = await browser.newPage();
      try {
        await mount(page, "android", true);
        const action = page.getByTestId("settings-" + id);
        await action.click();
        assert.deepEqual(await page.evaluate(() => calls), ["https://purama-ai.purama.dev" + route]);
        const error = page.getByRole("alert");
        await error.waitFor({ timeout: 2000 });
        assert.match(await error.textContent(), /Impossible/);
        await page.evaluate(() => { window.fail = false; });
        await action.click();
        await error.waitFor({ state: "detached", timeout: 2000 });
        assert.deepEqual(await page.evaluate(() => calls), Array(2).fill("https://purama-ai.purama.dev" + route));
      } finally {
        await page.close();
      }
    });
  }
});

test("consolidated native navigation remains independent of browser links", async (t) => {
  const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH });
  t.after(() => browser.close());
  const page = await browser.newPage();
  try {
    await mount(page, "android", true);
    for (const [id, route] of [["communication", "/communication"], ["accessible-one", "/accessible-one"], ["accessibility-watch", "/accessibility-watch"]]) {
      await page.getByTestId("settings-" + id).click();
      assert.equal(await page.evaluate(() => calls.at(-1)), route);
    }
    assert.deepEqual(await page.evaluate(() => calls), ["/communication", "/accessible-one", "/accessibility-watch"]);
    assert.equal(await page.getByRole("alert").count(), 0);
  } finally { await page.close(); }
});
