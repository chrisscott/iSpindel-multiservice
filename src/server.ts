import { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import fastify from "fastify";
import getConfig from "./config";
import debug from "./services/debug";
import ubidots from "./services/ubidots";
import httpHook from "./services/http";
import homeAssistant from "./services/homeassistant";

export interface ServerOptions {
  logger?: boolean | object;
}

const MAX_BODY_LIMIT_BYTES = 16 * 1024;

const runOnSuccess =
  (hook: (request: FastifyRequest) => Promise<void>) =>
  async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    if (reply.statusCode >= 200 && reply.statusCode < 300) {
      await hook(request);
    }
  };

/**
 * Creates and configures the Fastify server instance
 */
export async function createServer(opts: ServerOptions = {}): Promise<FastifyInstance> {
  const config = await getConfig();
  if (!config?.serverPath) {
    throw new Error("Error parsing config. Check for syntax errors. Missing serverPath.");
  }

  const { serverPath } = config;

  const loggerConfig =
    opts.logger !== undefined ? opts.logger : { level: process.env.ISMS_DEBUG ? "debug" : "info" };

  const server = fastify({
    logger: loggerConfig,
    bodyLimit: MAX_BODY_LIMIT_BYTES,
  });

  const routeOpts = {
    schema: {
      body: {
        type: "object",
        properties: {
          name: { type: "string" },
          ID: { type: "number" },
          token: { type: "string" },
          angle: { type: "number" },
          temperature: { type: "number" },
          temp_units: { type: "string" },
          battery: { type: "number" },
          gravity: { type: "number" },
          interval: { type: "number" },
          RSSI: { type: "number" },
        },
      },
    },
    onResponse: [
      runOnSuccess(debug),
      runOnSuccess(ubidots),
      runOnSuccess(httpHook),
      runOnSuccess(homeAssistant),
    ],
  };

  server.get("/", async () => "🍺");
  server.get(serverPath, async () => "Data should be POSTed to this endpoint");
  server.post(serverPath, routeOpts, async () => "ok");

  return server;
}

/**
 * Resolves the listen port from the environment, defaulting to 8080
 */
export function getPort(envPort = process.env.PORT): number {
  return envPort ? parseInt(envPort, 10) : 8080;
}

/**
 * Starts the server and listens on the configured port
 */
export default async (opts?: ServerOptions): Promise<FastifyInstance> => {
  const port = getPort();
  const server = await createServer(opts);

  try {
    await server.listen({ port, host: "::" });
  } catch (err) {
    server.log.error(err);
    process.exit(1);
  }

  return server;
};
