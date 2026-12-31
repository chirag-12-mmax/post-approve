import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

export default defineConfig(async () => ({
  plugins: [cloudflareTest({
    wrangler: { configPath: "./wrangler.jsonc" },
    miniflare: { bindings: {
      MIGRATIONS: await readD1Migrations("./migrations"), APP_URL: "https://app.test", TOKEN_KEY: btoa("k".repeat(32)), INSTAGRAM_CONFIG_ID: "ig-config",
      ...Object.fromEntries(["GOOGLE", "FACEBOOK", "INSTAGRAM", "THREADS", "LINKEDIN"].flatMap((n) => [[`${n}_CLIENT_ID`, `${n}-id`], [`${n}_CLIENT_SECRET`, `${n}-secret`]])),
    } },
  })],
  test: { testTimeout: 30_000 },
}));
