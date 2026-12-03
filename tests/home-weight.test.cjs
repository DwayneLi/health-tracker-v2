const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const vm = require("node:vm");
const ts = require("typescript");

test("family selection, both sync routes and readback use separate real workbooks", async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "home-weight-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const src = path.resolve(__dirname, "../src");
  const cache = new Map();
  const NextResponse = {
    next: () => ({ status: 200 }),
    json(body, options) {
      const cookies = new Map();
      return { body, status: options?.status ?? 200, cookies };
    },
  };

  function load(file) {
    if (cache.has(file)) return cache.get(file);
    const exports = {};
    cache.set(file, exports);
    const { outputText } = ts.transpileModule(fs.readFileSync(file, "utf8"), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    });
    vm.runInNewContext(outputText, {
      exports, URL, Buffer, console, process: { env: { HEALTH_DATA_DIR: directory } },
      require(name) {
        if (name === "next/server") return { NextResponse };
        if (name.startsWith("@/")) return load(path.join(src, name.slice(2) + ".ts"));
        if (name.startsWith(".")) return load(path.resolve(path.dirname(file), name + ".ts"));
        if (["xlsx", "fs", "path", "async_hooks", "node:crypto"].includes(name)) return require(name);
        throw new Error("Unexpected module: " + name);
      },
    }, { filename: file });
    return exports;
  }

  const api = (name) => load(path.join(src, "app/api", name, "route.ts"));
  function request({ who, fixed, body, origin, method = "POST" } = {}) {
    const url = new URL("http://localhost:3000/api/data?type=weight&days=1");
    return {
      url: url.href, nextUrl: url, method,
      headers: new Headers({
        host: url.host,
        ...(fixed ? { "x-health-member": fixed } : {}),
        ...(origin ? { origin } : {}),
      }),
      cookies: { get: () => who ? { value: who } : undefined },
      json: async () => body,
      text: async () => JSON.stringify(body),
    };
  }

  assert.equal((await api("data").GET(request())).status, 401);
  const selected = await api("login").POST(request({ body: { user: "admin" } }));
  const memberCookie = selected.cookies.get("ht_home_member");
  assert.equal(memberCookie, "admin");
  assert.equal((await api("whoami").GET(request({ who: memberCookie }))).body.user.user_id, "admin");

  const family = await api("login").POST(request({ body: { user: "family" } }));
  assert.equal(family.cookies.get("ht_home_member"), "family");

  const date = "2026-01-02";
  const syncBody = (value) => ({ records: [{ type: "weight", value, unit: "kg", date }] });
  assert.equal((await api("sync").POST(request({ who: "admin", fixed: "invalid", body: syncBody(1) }))).status, 401);
  assert.equal((await api("sync").POST(request({ who: "admin", body: syncBody(71) }))).body.status, "ok");

  const imported = await api("import").POST(request({
    who: "admin", fixed: "family",
    body: { mode: "merge", weight: [{ start: "2026-01-01T16:30:00Z", value: 63 }] },
  }));
  assert.equal(imported.body.synced.weight, 1);
  assert.equal(imported.body.user, "family");

  assert.equal((await api("sync").POST(request({ fixed: "admin", body: syncBody(72) }))).body.status, "ok");
  for (const [who, weight] of [["admin", 72], ["family", 63]]) {
    const readback = await api("data").GET(request({ who }));
    assert.equal(readback.body.weights.length, 1);
    assert.equal(readback.body.weights[0].date, date);
    assert.equal(readback.body.weights[0].weight, weight);
  }
  assert.ok(fs.existsSync(path.join(directory, "health_data.xlsx")));
  assert.ok(fs.existsSync(path.join(directory, "health_data_family.xlsx")));

  const { proxy } = load(path.join(src, "proxy.ts"));
  assert.equal(proxy(request({ origin: "https://unrelated.example" })).status, 403);
  const stale = request({ who: "family" });
  stale.headers.set("x-health-page-member", "admin");
  assert.equal(proxy(stale).status, 409);
});
