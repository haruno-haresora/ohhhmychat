import path from "node:path";
import fs from "node:fs";
import { fileURLToPath } from "node:url";

export interface ServerConfig {
  host: string;
  port: number;
  dataDir: string;
  webRoot?: string;
  corsOrigins: string[] | true | false;
  secureCookies: boolean;
  sessionDays: number;
  maxUploadBytes: number;
}

function booleanValue(value: string | undefined) {
  return value === "true" || value === "1";
}

function serverRootFromModule() {
  let directory = path.dirname(fileURLToPath(import.meta.url));
  while (directory !== path.dirname(directory)) {
    if (fs.existsSync(path.join(directory, "package.json"))) return directory;
    directory = path.dirname(directory);
  }
  return process.cwd();
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): ServerConfig {
  const dataDir = path.resolve(env.OMC_DATA_DIR ?? env.DATA_DIR ?? "data");
  const origins = env.OMC_CORS_ORIGINS?.split(",").map((value) => value.trim()).filter(Boolean);
  const defaultWebRoot = path.resolve(serverRootFromModule(), "../web/dist");

  return {
    host: env.OMC_HOST ?? env.HOST ?? "0.0.0.0",
    port: Number(env.OMC_PORT ?? env.PORT ?? 3000),
    dataDir,
    webRoot: path.resolve(env.OMC_WEB_ROOT ?? env.WEB_ROOT ?? defaultWebRoot),
    corsOrigins: origins?.includes("*") ? true : (origins?.length ? origins : false),
    secureCookies: booleanValue(env.OMC_SECURE_COOKIES ?? env.COOKIE_SECURE),
    sessionDays: Number(env.OMC_SESSION_DAYS ?? 30),
    maxUploadBytes: Number(env.OMC_MAX_UPLOAD_BYTES ?? env.MAX_UPLOAD_BYTES ?? 50 * 1024 * 1024)
  };
}
