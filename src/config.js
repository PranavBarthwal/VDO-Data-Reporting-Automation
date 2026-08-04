"use strict";

const fs = require("node:fs");
const path = require("node:path");

const projectRoot = path.resolve(__dirname, "..");

function loadEnvFile() {
  const envPath = path.join(projectRoot, ".env");
  if (!fs.existsSync(envPath)) return;

  const contents = fs.readFileSync(envPath, "utf8");
  for (const rawLine of contents.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;

    const separator = line.indexOf("=");
    if (separator < 1) continue;

    const key = line.slice(0, separator).trim();
    let value = line.slice(separator + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }

    if (process.env[key] === undefined) process.env[key] = value;
  }
}

function asBoolean(value, fallback) {
  if (value === undefined) return fallback;
  return ["1", "true", "yes", "on"].includes(String(value).toLowerCase());
}

function asPositiveInteger(value, fallback, name) {
  if (value === undefined || value === "") return fallback;
  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    throw new Error(`${name} must be a positive integer.`);
  }
  return parsed;
}

function resolveProjectPath(value, fallback) {
  const configured = value || fallback;
  return path.isAbsolute(configured)
    ? configured
    : path.resolve(projectRoot, configured);
}

function partnerEnvKey(partnerId, suffix) {
  return `${partnerId.replace(/[^a-z0-9]/gi, "_").toUpperCase()}_${suffix}`;
}

loadEnvFile();

const config = {
  projectRoot,
  headless: asBoolean(process.env.HEADLESS, true),
  stepTimeoutMs: asPositiveInteger(
    process.env.STEP_TIMEOUT_MS,
    30_000,
    "STEP_TIMEOUT_MS",
  ),
  reportTimeoutMs: asPositiveInteger(
    process.env.REPORT_TIMEOUT_MS,
    600_000,
    "REPORT_TIMEOUT_MS",
  ),
  downloadTimeoutMs: asPositiveInteger(
    process.env.DOWNLOAD_TIMEOUT_MS,
    600_000,
    "DOWNLOAD_TIMEOUT_MS",
  ),
  downloadDir: resolveProjectPath(
    process.env.DOWNLOAD_DIR,
    "downloads/raw",
  ),
  logDir: resolveProjectPath(process.env.LOG_DIR, "logs"),
  funnelInboxDir: process.env.FUNNEL_INBOX_DIR
    ? resolveProjectPath(process.env.FUNNEL_INBOX_DIR)
    : null,
};

function createPartnerRuntimeConfig(partner) {
  const defaults = partner.defaults;
  const partnerFunnelInbox =
    process.env[partnerEnvKey(partner.id, "FUNNEL_INBOX_DIR")];

  return {
    ...config,
    partnerId: partner.id,
    partnerName: partner.displayName,
    startUrl:
      process.env[partnerEnvKey(partner.id, "START_URL")] ||
      defaults.startUrl,
    stepTimeoutMs: asPositiveInteger(
      process.env[partnerEnvKey(partner.id, "STEP_TIMEOUT_MS")],
      defaults.stepTimeoutMs || config.stepTimeoutMs,
      partnerEnvKey(partner.id, "STEP_TIMEOUT_MS"),
    ),
    reportTimeoutMs: asPositiveInteger(
      process.env[partnerEnvKey(partner.id, "REPORT_TIMEOUT_MS")],
      defaults.reportTimeoutMs || config.reportTimeoutMs,
      partnerEnvKey(partner.id, "REPORT_TIMEOUT_MS"),
    ),
    downloadTimeoutMs: asPositiveInteger(
      process.env[partnerEnvKey(partner.id, "DOWNLOAD_TIMEOUT_MS")],
      defaults.downloadTimeoutMs || config.downloadTimeoutMs,
      partnerEnvKey(partner.id, "DOWNLOAD_TIMEOUT_MS"),
    ),
    downloadDir: resolveProjectPath(
      process.env[partnerEnvKey(partner.id, "DOWNLOAD_DIR")] ||
        process.env.DOWNLOAD_DIR,
      defaults.downloadDir,
    ),
    funnelInboxDir: partnerFunnelInbox
      ? resolveProjectPath(partnerFunnelInbox)
      : config.funnelInboxDir,
    authTimeoutMs: asPositiveInteger(
      process.env[partnerEnvKey(partner.id, "AUTH_TIMEOUT_MS")] ||
        process.env.AUTH_TIMEOUT_MS,
      defaults.authTimeoutMs || 300_000,
      partnerEnvKey(partner.id, "AUTH_TIMEOUT_MS"),
    ),
    credentials: {
      username:
        process.env[partnerEnvKey(partner.id, "USERNAME")] || null,
      password:
        process.env[partnerEnvKey(partner.id, "PASSWORD")] || null,
    },
  };
}

module.exports = {
  config,
  createPartnerRuntimeConfig,
};
