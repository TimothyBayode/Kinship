import assert from "node:assert/strict";
import { test } from "node:test";
import { buildApp } from "./app.js";
import { loadConfig } from "./config.js";

const config = loadConfig({
  NODE_ENV: "test",
  APP_ORIGIN: "http://127.0.0.1:5173",
  SUPABASE_URL: "https://example.supabase.co",
  SUPABASE_ANON_KEY: "test-anon-key-with-at-least-20-chars",
});

test("health reports supabase database", async () => {
  const app = await buildApp(config);
  test.after(() => app.close());
  const res = await app.inject({ method: "GET", url: "/api/health" });
  assert.equal(res.statusCode, 200);
  assert.equal(res.json().database, "supabase");
});

test("secrets endpoints require Supabase auth", async () => {
  const app = await buildApp(config);
  test.after(() => app.close());
  for (const init of [
    { method: "GET", url: "/api/uploads/cloudinary-config", headers: { origin: config.APP_ORIGIN } },
    { method: "POST", url: "/api/ai/chat", headers: { origin: config.APP_ORIGIN, "content-type": "application/json" }, payload: { familyId: "00000000-0000-0000-0000-000000000000", question: "hi" } },
  ] as const) {
    const res = await app.inject(init);
    assert.equal(res.statusCode, 401);
  }
});

test("rejects state-changing requests from another origin", async () => {
  const app = await buildApp(config);
  test.after(() => app.close());
  const res = await app.inject({
    method: "POST",
    url: "/api/ai/chat",
    headers: { origin: "https://attacker.example", "content-type": "application/json" },
    payload: { familyId: "00000000-0000-0000-0000-000000000000", question: "hi" },
  });
  assert.equal(res.statusCode, 403);
});
