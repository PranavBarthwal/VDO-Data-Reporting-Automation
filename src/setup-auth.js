"use strict";

const fs = require("node:fs");
const path = require("node:path");
const readline = require("node:readline/promises");
const { stdin: input, stdout: output } = require("node:process");
const { chromium } = require("playwright");
const { config } = require("./config");
const { Logger } = require("./logger");
const {
  createBrowserLaunchOptions,
  describeBrowserLaunchOptions,
  prepareDashboardPage,
} = require("./browser-session");

function createRunId() {
  return new Date().toISOString().replace(/[:.]/g, "-");
}

async function main() {
  const runId = `auth-${createRunId()}`;
  const logger = new Logger(config.logDir, runId);
  let context;

  try {
    logger.info("AUTH-01", "Creating the dedicated VDO.AI browser profile.", {
      profileDir: config.profileDir,
    });
    fs.mkdirSync(config.profileDir, { recursive: true });

    const browserOptions = createBrowserLaunchOptions({ headless: false });
    logger.info(
      "AUTH-02",
      "Opening a visible, maximized Chromium window.",
      {
        browserLaunchConfiguration:
          describeBrowserLaunchOptions(browserOptions),
      },
    );
    context = await chromium.launchPersistentContext(
      config.profileDir,
      browserOptions,
    );

    const page = context.pages()[0] || (await context.newPage());
    page.setDefaultTimeout(config.stepTimeoutMs);
    logger.info("AUTH-03", "Opening the VDO.AI dashboard.", {
      url: config.dashboardUrl,
    });
    await page.goto(config.dashboardUrl, {
      waitUntil: "domcontentloaded",
      timeout: config.stepTimeoutMs,
    });

    logger.info(
      "AUTH-04",
      "Waiting for you to complete login in the browser window.",
    );
    console.log(
      "\nComplete the VDO.AI login in the opened browser. When the dashboard is fully visible, return here and press Enter.\n",
    );

    const prompt = readline.createInterface({ input, output });
    await prompt.question("Press Enter after login is complete: ");
    prompt.close();

    logger.info("AUTH-05", "Login confirmation received; verifying dashboard.");
    await prepareDashboardPage({
      page,
      logger,
      step: "AUTH-05",
      timeoutMs: config.stepTimeoutMs,
      screenshotPath: path.join(
        config.logDir,
        `dashboard-loaded-${runId}.png`,
      ),
    });
    logger.info(
      "AUTH-06",
      "Closing Chromium so the authenticated profile is saved.",
    );
    await context.close();
    context = null;

    logger.info(
      "AUTH-07",
      "Authentication setup completed. You can now run npm.cmd run run.",
    );
  } catch (error) {
    logger.error("AUTH-FAILED", "Authentication setup failed.", {
      error: error.message,
      stack: error.stack,
    });
    if (context) await context.close().catch(() => {});
    process.exitCode = 1;
  }
}

main();
