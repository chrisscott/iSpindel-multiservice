import { test } from "tap";
import fs from "fs";
import os from "os";
import path from "path";
import sinon from "sinon";
import startServer, { createServer, getPort } from "../src/server";
import getConfig from "../src/config";
import { sanitizeUrlForLog } from "../src/helpers";

const flushHooks = () => new Promise((resolve) => setTimeout(resolve, 50));

test("server integration tests", async (t) => {
  // Set CONFIG_FILE_PATH to use test config
  const testConfigPath = path.join(process.cwd(), "config.test.json");
  process.env.CONFIG_FILE_PATH = testConfigPath;

  let fetchStub: sinon.SinonStub;

  t.beforeEach(() => {
    fetchStub = sinon
      .stub(globalThis, "fetch")
      .callsFake(() => Promise.resolve(new Response("ok", { status: 200 })));
  });

  t.afterEach(() => {
    sinon.restore();
  });

  await t.test("GET / returns beer emoji", async (t) => {
    const server = await createServer({ logger: false });

    const response = await server.inject({
      method: "GET",
      url: "/",
    });

    t.equal(response.statusCode, 200, "returns 200");
    t.equal(response.body, "🍺", "returns beer emoji");

    await server.close();
  });

  await t.test("GET /brew (from config.test.json) returns message", async (t) => {
    const server = await createServer({ logger: false });

    const response = await server.inject({
      method: "GET",
      url: "/brew",
    });

    t.equal(response.statusCode, 200, "returns 200");
    t.equal(response.body, "Data should be POSTed to this endpoint", "returns expected message");

    await server.close();
  });

  await t.test("POST /brew with valid iSpindel data returns ok", async (t) => {
    const server = await createServer({ logger: false });

    const ispindelData = {
      name: "iSpindel001",
      ID: 12345,
      token: "test-token",
      angle: 45.5,
      temperature: 68.2,
      temp_units: "F",
      battery: 3.8,
      gravity: 1.05,
      interval: 900,
      RSSI: -65,
    };

    const response = await server.inject({
      method: "POST",
      url: "/brew",
      payload: ispindelData,
    });
    await flushHooks();

    t.equal(response.statusCode, 200, "returns 200");
    t.equal(response.body, "ok", "returns ok");
    t.ok(fetchStub.called, "forwards valid POST to configured services");

    await server.close();
  });

  await t.test("POST /brew accepts data even if fields are missing", async (t) => {
    const server = await createServer({ logger: false });

    // The schema has optional fields, so partial data is accepted
    const response = await server.inject({
      method: "POST",
      url: "/brew",
      payload: { name: "test" },
    });
    await flushHooks();

    t.equal(response.statusCode, 200, "returns 200 even with partial data");

    await server.close();
  });

  await t.test("POST to unknown route does not trigger service hooks", async (t) => {
    const server = await createServer({ logger: false });

    const response = await server.inject({
      method: "POST",
      url: "/not-the-configured-path",
      payload: { name: "attacker", temperature: 70 },
    });
    await flushHooks();

    t.equal(response.statusCode, 404, "returns 404");
    t.notOk(fetchStub.called, "does not forward data on 404");

    await server.close();
  });

  await t.test(
    "POST /brew with invalid schema returns 400 and does not trigger hooks",
    async (t) => {
      const server = await createServer({ logger: false });

      const response = await server.inject({
        method: "POST",
        url: "/brew",
        payload: { name: "iSpindel001", angle: "not-a-number" },
      });
      await flushHooks();

      t.equal(response.statusCode, 400, "rejects invalid angle type with 400");
      t.notOk(fetchStub.called, "does not forward data on 400 validation error");

      await server.close();
    },
  );

  await t.test("config.test.json is valid and loads correctly", async (t) => {
    const configPath = path.join(process.cwd(), "config.test.json");
    const config = await getConfig(configPath);

    t.ok(config, "config loads");
    t.equal(config.serverPath, "/brew", "serverPath is /brew");
    t.ok(config.services, "services array exists");
    t.equal(config.services.length, 1, "has one service");
    t.equal(config.services[0].type, "http", "service type is http");
  });

  await t.test("config.example.json is valid and loads correctly", async (t) => {
    const configPath = path.join(process.cwd(), "config.example.json");
    const config = await getConfig(configPath);

    t.ok(config, "config loads");
    t.equal(config.serverPath, "/mySpindel", "serverPath is /mySpindel");
    t.ok(config.services, "services array exists");
    t.ok(config.services.length > 0, "has services configured");
  });

  await t.test(
    "config env substitution handles defaults and prevents JSON injection",
    async (t) => {
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ispindel-test-"));
      const tmpConfig = path.join(tmpDir, "config.json");
      fs.writeFileSync(
        tmpConfig,
        JSON.stringify({
          serverPath: "/${TEST_PATH:-defaultPath}",
          retries: 3,
          services: [
            {
              type: "http",
              url: "https://example.com/hook",
              token: "${TEST_INJECT_TOKEN}",
            },
          ],
        }),
      );

      const maliciousVal = 'abc", "injected": true, "x": "def';
      process.env.TEST_INJECT_TOKEN = maliciousVal;
      delete process.env.TEST_PATH;

      try {
        const config = await getConfig(tmpConfig);
        t.equal(config.serverPath, "/defaultPath", "uses default when env var unset");
        t.equal(
          config.services[0].token,
          maliciousVal,
          "keeps quotes/special characters safely inside string value",
        );
        t.notOk(
          "injected" in (config.services[0] as unknown as Record<string, unknown>),
          "does not inject extra JSON keys",
        );
      } finally {
        delete process.env.TEST_INJECT_TOKEN;
        fs.rmSync(tmpDir, { recursive: true, force: true });
      }
    },
  );

  await t.test(
    "config throws when file does not exist and helper handles invalid URLs",
    async (t) => {
      await t.rejects(getConfig("/nonexistent/path/config.json"), /does not exist/);
      t.equal(sanitizeUrlForLog("not a url"), "[invalid-url]", "handles invalid URLs safely");
    },
  );

  await t.test(
    "getConfig falls back to default config.json when CONFIG_FILE_PATH is unset",
    async (t) => {
      const savedConfigPath = process.env.CONFIG_FILE_PATH;
      delete process.env.CONFIG_FILE_PATH;
      const existsStub = sinon.stub(fs, "existsSync").returns(false);

      try {
        await t.rejects(getConfig(), /config\.json does not exist/);
        t.ok(existsStub.calledOnce, "checked default config path");
        t.match(
          existsStub.firstCall.args[0] as string,
          /config\.json$/,
          "default path ends with config.json",
        );
      } finally {
        process.env.CONFIG_FILE_PATH = savedConfigPath;
      }
    },
  );

  await t.test("createServer rejects when config is missing serverPath", async (t) => {
    const savedConfigPath = process.env.CONFIG_FILE_PATH;
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ispindel-missing-path-"));
    const tmpConfig = path.join(tmpDir, "config.json");
    fs.writeFileSync(tmpConfig, JSON.stringify({ services: [] }));
    process.env.CONFIG_FILE_PATH = tmpConfig;

    try {
      await t.rejects(createServer({ logger: false }), /Missing serverPath/);
    } finally {
      process.env.CONFIG_FILE_PATH = savedConfigPath;
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  await t.test("createServer configures default logger based on ISMS_DEBUG", async (t) => {
    const savedDebug = process.env.ISMS_DEBUG;

    try {
      delete process.env.ISMS_DEBUG;
      const infoServer = await createServer();
      t.equal(infoServer.log.level, "info", "defaults to info log level");
      await infoServer.close();

      process.env.ISMS_DEBUG = "1";
      const debugServer = await createServer();
      t.equal(debugServer.log.level, "debug", "uses debug log level when ISMS_DEBUG is set");
      await debugServer.close();
    } finally {
      if (savedDebug === undefined) {
        delete process.env.ISMS_DEBUG;
      } else {
        process.env.ISMS_DEBUG = savedDebug;
      }
    }
  });

  await t.test("getPort resolves PORT env var or defaults to 8080", async (t) => {
    const savedPort = process.env.PORT;
    try {
      delete process.env.PORT;
      t.equal(getPort(), 8080, "defaults to 8080 when PORT is unset");
      t.equal(getPort("3000"), 3000, "parses explicit port string");
    } finally {
      if (savedPort === undefined) {
        delete process.env.PORT;
      } else {
        process.env.PORT = savedPort;
      }
    }
  });

  await t.test("startServer listens on configured port and exits on listen error", async (t) => {
    const savedPort = process.env.PORT;

    try {
      process.env.PORT = "0";
      const server = await startServer({ logger: false });
      t.ok(server.server.listening, "server is listening on ephemeral port");
      await server.close();

      process.env.PORT = "99999";
      const exitStub = sinon.stub(process, "exit");
      const failedServer = await startServer({ logger: false });
      t.ok(exitStub.calledOnceWithExactly(1), "exits with code 1 when listen fails");
      await failedServer.close();
    } finally {
      if (savedPort === undefined) {
        delete process.env.PORT;
      } else {
        process.env.PORT = savedPort;
      }
    }
  });

  // Clean up
  t.teardown(() => {
    delete process.env.CONFIG_FILE_PATH;
  });
});
