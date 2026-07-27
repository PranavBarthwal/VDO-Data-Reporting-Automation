"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { chromium } = require("playwright");
const { config } = require("./config");
const { Logger } = require("./logger");
const {
  createBrowserLaunchOptions,
  describeBrowserLaunchOptions,
  prepareDashboardPage,
} = require("./browser-session");
const {
  clickGenerateReport,
  clickMatchedLocator,
  clickFirstVisible,
  findVisibleLocator,
  isAuthenticationRequired,
  statsCandidates,
  unifiedReportingCandidates,
  generateReportCandidates,
  saveExportCandidates,
  exportExcelCandidates,
} = require("./browser-helpers");

function createRunId() {
  return new Date().toISOString().replace(/[:.]/g, "-");
}

function safeFilename(value) {
  return value.replace(/[<>:"/\\|?*\u0000-\u001F]/g, "_");
}

function validateExcelFile(filePath) {
  const stats = fs.statSync(filePath);
  if (stats.size === 0) throw new Error("Downloaded file is empty.");

  const handle = fs.openSync(filePath, "r");
  const header = Buffer.alloc(8);
  fs.readSync(handle, header, 0, header.length, 0);
  fs.closeSync(handle);

  const isZipBasedExcel = header[0] === 0x50 && header[1] === 0x4b;
  const isLegacyExcel =
    header[0] === 0xd0 &&
    header[1] === 0xcf &&
    header[2] === 0x11 &&
    header[3] === 0xe0;

  if (!isZipBasedExcel && !isLegacyExcel) {
    throw new Error(
      "The downloaded file does not have a valid XLSX/XLS signature. It may be an HTML error or login page.",
    );
  }

  return stats.size;
}

function handoffToFunnel(sourceFile, logger) {
  if (!config.funnelInboxDir) {
    logger.info(
      "STEP-10",
      "Funnel handoff skipped because FUNNEL_INBOX_DIR is not configured.",
    );
    return null;
  }

  fs.mkdirSync(config.funnelInboxDir, { recursive: true });
  const finalPath = path.join(
    config.funnelInboxDir,
    path.basename(sourceFile),
  );
  const partialPath = `${finalPath}.partial`;

  logger.info("STEP-10", "Copying the validated report to the funnel inbox.", {
    destination: finalPath,
  });
  fs.copyFileSync(sourceFile, partialPath);
  fs.renameSync(partialPath, finalPath);
  logger.info("STEP-10", "Funnel handoff completed atomically.", {
    destination: finalPath,
  });
  return finalPath;
}

async function main() {
  const runId = createRunId();
  const logger = new Logger(config.logDir, runId);
  let context;
  let page;
  let tracingStarted = false;

  fs.mkdirSync(config.profileDir, { recursive: true });
  fs.mkdirSync(config.downloadDir, { recursive: true });

  try {
    logger.info("STEP-01", "Starting VDO.AI report automation.", {
      headless: config.headless,
      dashboardUrl: config.dashboardUrl,
      downloadDir: config.downloadDir,
    });

    const browserOptions = createBrowserLaunchOptions({
      headless: config.headless,
    });
    logger.info(
      "STEP-02",
      "Launching Chromium with the saved VDO.AI profile.",
      {
        browserLaunchConfiguration:
          describeBrowserLaunchOptions(browserOptions),
      },
    );
    context = await chromium.launchPersistentContext(
      config.profileDir,
      browserOptions,
    );
    await context.tracing.start({
      screenshots: true,
      snapshots: true,
      sources: true,
    });
    tracingStarted = true;
    page = context.pages()[0] || (await context.newPage());
    page.setDefaultTimeout(config.stepTimeoutMs);

    logger.info("STEP-03", "Opening the VDO.AI dashboard.");
    await page.goto(config.dashboardUrl, {
      waitUntil: "domcontentloaded",
      timeout: config.stepTimeoutMs,
    });
    await prepareDashboardPage({
      page,
      logger,
      step: "STEP-03",
      timeoutMs: config.stepTimeoutMs,
      screenshotPath: path.join(
        config.logDir,
        `dashboard-loaded-${runId}.png`,
      ),
    });

    if (await isAuthenticationRequired(page)) {
      throw new Error(
        "VDO.AI authentication is required or has expired. Run npm.cmd run setup-auth and then retry.",
      );
    }

    logger.info("STEP-04", "Opening Stats and Unified Reporting.");
    let unifiedMatch;
    try {
      unifiedMatch = await findVisibleLocator(
        unifiedReportingCandidates(page),
        2_000,
        "Unified Reporting sidebar item",
        logger,
        "STEP-04",
      );
      logger.info(
        "STEP-04",
        "Stats is already expanded; Unified Reporting is visible.",
        { selector: unifiedMatch.label },
      );
    } catch {
      await clickFirstVisible({
        candidates: statsCandidates(page),
        timeoutMs: config.stepTimeoutMs,
        description: "Stats sidebar item",
        logger,
        step: "STEP-04",
      });
      unifiedMatch = await findVisibleLocator(
        unifiedReportingCandidates(page),
        config.stepTimeoutMs,
        "Unified Reporting sidebar item",
        logger,
        "STEP-04",
      );
    }

    const alreadyOnUnifiedReporting =
      /reporting\.php.*(?:u?type)=unified/i.test(page.url());
    if (alreadyOnUnifiedReporting) {
      logger.info(
        "STEP-04",
        "Unified Reporting is already loaded; skipping a redundant sidebar click.",
        {
          currentUrl: page.url(),
          selector: unifiedMatch.label,
        },
      );
    } else {
      const unifiedNavigation = page
        .waitForURL(/reporting\.php.*(?:u?type)=unified/i, {
          timeout: config.stepTimeoutMs,
        })
        .catch(() => null);
      await clickMatchedLocator({
        match: unifiedMatch,
        timeoutMs: config.stepTimeoutMs,
        description: "Unified Reporting sidebar item",
        logger,
        step: "STEP-04",
      });
      await unifiedNavigation;
      await page
        .waitForLoadState("networkidle", {
          timeout: Math.min(config.stepTimeoutMs, 15_000),
        })
        .catch(() => null);
      logger.info("STEP-04", "Unified Reporting opened.", {
        currentUrl: page.url(),
        selector: unifiedMatch.label,
      });
    }

    await clickGenerateReport({
      candidates: generateReportCandidates(page),
      timeoutMs: config.stepTimeoutMs,
      logger,
      step: "STEP-05",
    });
    logger.info(
      "STEP-05",
      "Generate Report handler invoked; waiting for Save & Export as confirmation.",
      { timeoutMs: config.reportTimeoutMs },
    );

    const saveExport = await findVisibleLocator(
      saveExportCandidates(page),
      config.reportTimeoutMs,
      "Save & Export button",
      logger,
      "STEP-06",
    );
    logger.info("STEP-06", "Generated report is ready.", {
      selector: saveExport.label,
    });
    await clickMatchedLocator({
      match: saveExport,
      timeoutMs: config.stepTimeoutMs,
      description: "Save & Export button",
      logger,
      step: "STEP-06",
    });

    const excelExport = await findVisibleLocator(
      exportExcelCandidates(page),
      config.stepTimeoutMs,
      "Export as Excel option",
      logger,
      "STEP-07",
    );
    logger.info("STEP-07", "Export as Excel option is visible.", {
      selector: excelExport.label,
    });

    const downloadPromise = page.waitForEvent("download", {
      timeout: config.downloadTimeoutMs,
    });
    await clickMatchedLocator({
      match: excelExport,
      timeoutMs: config.stepTimeoutMs,
      description: "Export as Excel option",
      logger,
      step: "STEP-07",
    });
    logger.info(
      "STEP-07",
      "Clicked Export as Excel; waiting for the download.",
      { timeoutMs: config.downloadTimeoutMs },
    );

    const download = await downloadPromise;
    const downloadFailure = await download.failure();
    if (downloadFailure) {
      throw new Error(`Browser download failed: ${downloadFailure}`);
    }

    const suggestedName = safeFilename(download.suggestedFilename());
    const extension = path.extname(suggestedName).toLowerCase();
    const outputExtension =
      extension === ".xlsx" || extension === ".xls" ? extension : ".xlsx";
    const baseName = path.basename(suggestedName, extension || undefined);
    const outputName = `${safeFilename(baseName)}-${runId}${outputExtension}`;
    const outputPath = path.join(config.downloadDir, outputName);

    logger.info("STEP-08", "Saving the Excel export to the local system.", {
      suggestedName,
      outputPath,
    });
    await download.saveAs(outputPath);
    logger.info("STEP-08", "Excel export saved.", { outputPath });

    logger.info("STEP-09", "Validating the downloaded Excel file.");
    const fileSizeBytes = validateExcelFile(outputPath);
    logger.info("STEP-09", "Excel validation passed.", {
      outputPath,
      fileSizeBytes,
    });

    const funnelPath = handoffToFunnel(outputPath, logger);

    if (tracingStarted) {
      await context.tracing.stop();
      tracingStarted = false;
    }
    await context.close();
    context = null;

    logger.info("COMPLETE", "VDO.AI report automation completed successfully.", {
      outputPath,
      funnelPath,
      logFile: logger.logFile,
    });
  } catch (error) {
    logger.error("FAILED", "VDO.AI report automation failed.", {
      error: error.message,
      stack: error.stack,
      currentUrl: page ? page.url() : null,
    });

    if (page) {
      const screenshotPath = path.join(
        config.logDir,
        `failure-${runId}.png`,
      );
      await page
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
      const tracePath = path.join(config.logDir, `failure-${runId}.zip`);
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
