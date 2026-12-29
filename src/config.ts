import fs from "fs";

export interface Service {
  type: string;
  deviceLabel?: string;
  token?: string;
  url: string;
  headers?: { [key: string]: string };
}

export interface Config {
  serverPath?: string;
  services: Service[];
}

const ENV_VAR_PATTERN = /\$\{\s*([a-zA-Z_][a-zA-Z0-9_]*)(?::-([^}]*))?\s*\}/g;

const substituteEnvInString = (value: string): string =>
  value.replace(ENV_VAR_PATTERN, (_match, varName: string, defaultValue?: string) => {
    const envVal = process.env[varName];
    if (envVal !== undefined) {
      return envVal;
    }
    return defaultValue ?? "";
  });

const substituteEnvVars = (value: unknown): unknown => {
  if (typeof value === "string") {
    return substituteEnvInString(value);
  }
  if (Array.isArray(value)) {
    return value.map(substituteEnvVars);
  }
  if (value !== null && typeof value === "object") {
    const result: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(value)) {
      result[key] = substituteEnvVars(val);
    }
    return result;
  }
  return value;
};

export default async (
  templateFile = process.env.CONFIG_FILE_PATH
    ? process.env.CONFIG_FILE_PATH
    : `${__dirname}/../../config.json`,
): Promise<Config> => {
  if (!fs.existsSync(templateFile)) {
    throw new Error(`Template file ${templateFile} does not exist.`);
  }
  process.stdout.write(`Using config file ${templateFile}\n`);
  const rawContents = await fs.promises.readFile(templateFile, "utf8");
  const parsed: unknown = JSON.parse(rawContents);
  return substituteEnvVars(parsed) as Config;
};
