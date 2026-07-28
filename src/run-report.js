"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { chromium } = require("playwright");
const { createPartnerRuntimeConfig } = require("./config");
const { Logger } = require("./logger");
const {
  createBrowserLaunchOptions,
  describeBrowserLaunchOptions,
} = require("./browser-session");
const {
  buildOutputPath,
  handoffToFunnel,
  validateReportFile,
} = require("./report-files");
const { getPartner, listPartnerIds } = require("./partners");

function createRunId() {
  return new Date().toISOString().replace(/[:.]/g, "-");
}

function parseArguments(argv) {
  let partnerId = process.env.PARTNER || "vdo";
  let listPartners = false;

  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === "--list-partners") {
      listPartners = true;
    } else if (argument === "--partner") {
      partnerId = argv[index + 1];
      index += 1;
    } else if (argument.startsWith("--partner=")) {
      partnerId = argument.slice("--partner=".length);
    }
  }

  if (!partnerId) {
    throw new Error("--partner requires a partner id.");
  }

  return {
    partnerId: String(partnerId).trim().toLowerCase(),
    listPartners,
  };
}

function attachPageDiagnostics(page, logger) {
  page.on("pageerror", (error) => {
    logger.error("BROWSER", "Uncaught browser page error.", {
      error: error.message,
      currentUrl: page.url(),
    });
  });
  page.on("console", (message) => {
    if (message.type() !== "error") return;
    logger.warn("BROWSER", "Browser console error.", {
      message: message.text(),
      currentUrl: page.url(),
    });
  });
}

async function main() {
  const argumentsResult = parseArguments(process.argv.slice(2));
  if (argumentsResult.listPartners) {
    console.log(listPartnerIds().join("\n"));
    return;
  }

  const partner = getPartner(argumentsResult.partnerId);
  const runtime = createPartnerRuntimeConfig(partner);
  const runId = createRunId();
  const logger = new Logger(
    runtime.logDir,
    runId,
    partner.defaults.logPrefix,
  );
  let context;
  let page;
  let tracingStarted = false;

  fs.mkdirSync(runtime.profileDir, { recursive: true });
  fs.mkdirSync(runtime.downloadDir, { recursive: true });

  try {
    logger.info("RUN-01", "Starting partner report automation.", {
      partnerId: partner.id,
      partnerName: partner.displayName,
      headless: runtime.headless,
      startUrl: runtime.startUrl,
      profileDir: runtime.profileDir,
      downloadDir: runtime.downloadDir,
    });

    const browserOptions = createBrowserLaunchOptions({
      headless: runtime.headless,
    });
    logger.info(
      "RUN-02",
      "Launching Chromium with the partner browser profile.",
      {
        browserLaunchConfiguration:
          describeBrowserLaunchOptions(browserOptions),
      },
    );
    context = await chromium.launchPersistentContext(
      runtime.profileDir,
      browserOptions,
    );
    await context.tracing.start({
      screenshots: true,
      snapshots: true,
      sources: true,
    });
    tracingStarted = true;

    page = context.pages()[0] || (await context.newPage());
    page.setDefaultTimeout(runtime.stepTimeoutMs);
    attachPageDiagnostics(page, logger);
    context.on("page", (newPage) => {
      attachPageDiagnostics(newPage, logger);
    });

    const result = await partner.run({
      page,
      context,
      runtime,
      logger,
      runId,
    });
    page = result.page || page;
    const download = result.download;
    if (!download) {
      throw new Error(
        `${partner.displayName} workflow did not return a browser download.`,
      );
    }

    const downloadFailure = await download.failure();
    if (downloadFailure) {
      throw new Error(`Browser download failed: ${downloadFailure}`);
    }

    const { suggestedName, outputPath } = buildOutputPath({
      downloadDir: runtime.downloadDir,
      suggestedFilename: download.suggestedFilename(),
      runId,
      fallbackExtension: partner.defaults.fallbackExtension,
    });
    logger.info("FILE-01", "Saving the partner report locally.", {
      suggestedName,
      outputPath,
    });
    await download.saveAs(outputPath);
    logger.info("FILE-01", "Partner report saved.", { outputPath });

    logger.info("FILE-02", "Validating the downloaded report.");
    const validation = validateReportFile(outputPath);
    logger.info("FILE-02", "Downloaded report validation passed.", {
      outputPath,
      ...validation,
    });

    const funnelPath = handoffToFunnel(
      outputPath,
      runtime.funnelInboxDir,
      logger,
    );

    if (tracingStarted) {
      await context.tracing.stop();
      tracingStarted = false;
    }
    await context.close();
    context = null;

    logger.info(
      "COMPLETE",
      "Partner report automation completed successfully.",
      {
        partnerId: partner.id,
        partnerName: partner.displayName,
        outputPath,
        funnelPath,
        logFile: logger.logFile,
      },
    );
  } catch (error) {
    const activePage = context
      ? context.pages().findLast((candidate) => !candidate.isClosed()) || page
      : page;
    const failureBaseName =
      partner.id === "vdo"
        ? `failure-${runId}`
        : `failure-${partner.id}-${runId}`;
    logger.error("FAILED", "Partner report automation failed.", {
      partnerId: partner.id,
      partnerName: partner.displayName,
      error: error.message,
      stack: error.stack,
      currentUrl: activePage ? activePage.url() : null,
    });

    if (activePage) {
      const screenshotPath = path.join(
        runtime.logDir,
        `${failureBaseName}.png`,
      );
      await activePage
        .screenshot({ path: screenshotPath, fullPage: true })
        .then(() =>
          logger.info("FAILED", "Failure screenshot saved.", {
            screenshotPath,
          }),
        )
        .catch((screenshotError) =>
          logger.warn("FAILED", "Could not save failure screenshot.", {
            error: screenshotError.message,
          }),
        );
    }

    if (context && tracingStarted) {
      const tracePath = path.join(
        runtime.logDir,
        `${failureBaseName}.zip`,
      );
      await context.tracing
        .stop({ path: tracePath })
        .then(() =>
          logger.info("FAILED", "Playwright failure trace saved.", {
            tracePath,
          }),
        )
        .catch((traceError) =>
          logger.warn("FAILED", "Could not save Playwright failure trace.", {
            error: traceError.message,
          }),
        );
    }

    if (context) await context.close().catch(() => {});
    process.exitCode = 1;
  }
}

main();
