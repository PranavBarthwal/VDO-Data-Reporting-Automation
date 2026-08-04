"use strict";

const fs = require("node:fs");
const path = require("node:path");

class Logger {
  constructor(logDir, runId, logPrefix = "partner-report") {
    fs.mkdirSync(logDir, { recursive: true });
    this.runId = runId;
    this.logFile = path.join(logDir, `${logPrefix}-${runId}.log`);
  }

  write(level, step, message, details = {}) {
    const record = {
      timestamp: new Date().toISOString(),
      level,
      runId: this.runId,
      step,
      message,
      ...details,
    };

    const line = JSON.stringify(record);
    fs.appendFileSync(this.logFile, `${line}\n`, "utf8");

    const detailText =
      Object.keys(details).length > 0 ? ` ${JSON.stringify(details)}` : "";
    console.log(
      `[${record.timestamp}] [${level}] [${step}] ${message}${detailText}`,
    );
  }

  info(step, message, details) {
    this.write("INFO", step, message, details);
  }

  warn(step, message, details) {
    this.write("WARN", step, message, details);
  }

  error(step, message, details) {
    this.write("ERROR", step, message, details);
  }
}

module.exports = { Logger };
