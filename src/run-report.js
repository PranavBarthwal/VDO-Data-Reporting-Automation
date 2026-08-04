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
const { getPartner, listPartnerIds } = require("./partners");
const {
  buildOutputPath,
  handoffToFunnel,
  validateReportFile,
} = require("./report-files");

function createRunId() {
  return new Date().toISOString().replace(/[:.]/g, "-");
}

function requestedPartnerId() {
  const argument = process.argv.find((value) => value.startsWith("--partner="));
  return argument ? argument.slice("--partner=".length) : process.env.PARTNER || "datawrkzz";
}

async function launchPartnerBrowser(partner, runtime, logger) {
  const options = createBrowserLaunchOptions({ headless: runtime.headless });
  logger.info("RUN-02", "Launching Chromium.", {
    partner: partner.id,
    headless: runtime.headless,
    sessionPersistence: "ephemeral",
    browserLaunchConfiguration: describeBrowserLaunchOptions(options),
  });

  const { acceptDownloads, viewport, ...launchOptions } = options;
  const browser = await chromium.launch(launchOptions);
  const context = await browser.newContext({ acceptDownloads, viewport });
  return { browser, context };
}

async function main() {
  if (process.argv.includes("--list-partners")) {
    console.log(listPartnerIds().join("\n"));
    return;
  }

  const partner = getPartner(requestedPartnerId());
  const runtime = createPartnerRuntimeConfig(partner);
  const runId = createRunId();
  const logger = new Logger(runtime.logDir, runId, partner.defaults.logPrefix);
  let browser;
  let context;
  let page;
  let tracingStarted = false;

  fs.mkdirSync(runtime.downloadDir, { recursive: true });

  try {
    logger.info("RUN-01", `Starting ${partner.displayName} report automation.`, {
      partner: partner.id,
      headless: runtime.headless,
      startUrl: runtime.startUrl,
      downloadDir: runtime.downloadDir,
      sessionPersistence: "ephemeral",
    });
    ({ browser, context } = await launchPartnerBrowser(partner, runtime, logger));
    await context.tracing.start({ screenshots: true, snapshots: true, sources: true });
    tracingStarted = true;
    page = context.pages()[0] || (await context.newPage());
    page.setDefaultTimeout(runtime.stepTimeoutMs);

    logger.info("RUN-03", `Opening ${partner.displayName}.`, {
      startUrl: runtime.startUrl,
    });
    await page.goto(runtime.startUrl, {
      waitUntil: "domcontentloaded",
      timeout: runtime.stepTimeoutMs,
    });
    logger.info("RUN-03", "Initial page opened.", {
      currentUrl: page.url(),
      title: await page.title().catch(() => null),
    });

    const result = await partner.run({
      browser,
      context,
      page,
      runtime,
      logger,
      runId,
      logDir: runtime.logDir,
    });
    page = result.page || page;
    const downloadFailure = await result.download.failure();
    if (downloadFailure) throw new Error(`Browser download failed: ${downloadFailure}`);

    const output = buildOutputPath({
      downloadDir: runtime.downloadDir,
      suggestedFilename: result.download.suggestedFilename(),
      runId,
      fallbackExtension: partner.defaults.fallbackExtension,
    });
    logger.info("FILE-01", "Saving downloaded report.", output);
    await result.download.saveAs(output.outputPath);
    const validation = validateReportFile(output.outputPath);
    logger.info("FILE-02", "Downloaded report validation passed.", {
      outputPath: output.outputPath,
      ...validation,
    });
    const funnelPath = handoffToFunnel(output.outputPath, runtime.funnelInboxDir, logger);

    await context.tracing.stop();
    tracingStarted = false;
    await context.close();
    context = null;
    if (browser) await browser.close();
    browser = null;
    logger.info("COMPLETE", `${partner.displayName} automation completed successfully.`, {
      outputPath: output.outputPath,
      funnelPath,
      logFile: logger.logFile,
    });
  } catch (error) {
    const livePage = page && !page.isClosed()
      ? page
      : context
        ? [...context.pages()].reverse().find((candidate) => !candidate.isClosed())
        : null;
    logger.error("FAILED", `${partner.displayName} automation failed.`, {
      error: error.message,
      stack: error.stack,
      currentUrl: livePage ? livePage.url() : null,
    });
    const artifactTag = `${partner.id}-`;
    if (livePage) {
      const screenshotPath = path.join(runtime.logDir, `failure-${artifactTag}${runId}.png`);
      await livePage.screenshot({ path: screenshotPath, fullPage: true })
        .then(() => logger.info("FAILED", "Failure screenshot saved.", { screenshotPath }))
        .catch((screenshotError) => logger.warn("FAILED", "Could not save failure screenshot.", { error: screenshotError.message }));
    }
    if (context && tracingStarted) {
      const tracePath = path.join(runtime.logDir, `failure-${artifactTag}${runId}.zip`);
      await context.tracing.stop({ path: tracePath })
        .then(() => logger.info("FAILED", "Playwright failure trace saved.", { tracePath }))
        .catch((traceError) => logger.warn("FAILED", "Could not save Playwright failure trace.", { error: traceError.message }));
    }
    if (context) await context.close().catch(() => {});
    if (browser) await browser.close().catch(() => {});
    process.exitCode = 1;
  }
}

main();
