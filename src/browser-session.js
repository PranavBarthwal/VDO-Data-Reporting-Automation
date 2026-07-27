"use strict";

const HEADLESS_VIEWPORT = Object.freeze({
  width: 1920,
  height: 1080,
});

function createBrowserLaunchOptions({ headless }) {
  return {
    headless,
    acceptDownloads: true,
    viewport: headless ? { ...HEADLESS_VIEWPORT } : null,
    args: headless ? [] : ["--start-maximized"],
  };
}

function describeBrowserLaunchOptions(options) {
  return {
    headless: options.headless,
    acceptDownloads: options.acceptDownloads,
    viewport: options.viewport,
    args: options.args,
  };
}

async function waitForLoadStateWithLogging({
  page,
  state,
  timeoutMs,
  logger,
  step,
}) {
  try {
    await page.waitForLoadState(state, { timeout: timeoutMs });
    logger.info(step, `Page reached ${state} load state.`);
    return true;
  } catch (error) {
    logger.warn(
      step,
      `Page did not reach ${state} load state before the timeout; continuing with the loaded UI.`,
      {
        timeoutMs,
        error: error.message,
      },
    );
    return false;
  }
}

async function resetPageZoom(page, logger, step) {
  const shortcut = process.platform === "darwin" ? "Meta+0" : "Control+0";

  await page.bringToFront();
  await page.keyboard.press(shortcut);

  const cdpSession = await page.context().newCDPSession(page);
  try {
    await cdpSession.send("Emulation.setPageScaleFactor", {
      pageScaleFactor: 1,
    });
  } finally {
    await cdpSession.detach();
  }

  logger.info(step, "Reset Chromium page zoom and page scale to 100%.", {
    shortcut,
  });
}

async function readWindowDimensions(page) {
  return page.evaluate(() => ({
    viewport: {
      width: window.innerWidth,
      height: window.innerHeight,
    },
    outerWindow: {
      width: window.outerWidth,
      height: window.outerHeight,
    },
    document: {
      width: document.documentElement.clientWidth,
      height: document.documentElement.clientHeight,
    },
    screen: {
      width: window.screen.width,
      height: window.screen.height,
      availableWidth: window.screen.availWidth,
      availableHeight: window.screen.availHeight,
    },
    devicePixelRatio: window.devicePixelRatio,
  }));
}

async function prepareDashboardPage({
  page,
  logger,
  step,
  timeoutMs,
  screenshotPath,
}) {
  logger.info(step, "Waiting for the dashboard page and UI content to load.", {
    timeoutMs,
  });

  await waitForLoadStateWithLogging({
    page,
    state: "domcontentloaded",
    timeoutMs,
    logger,
    step,
  });
  await waitForLoadStateWithLogging({
    page,
    state: "load",
    timeoutMs,
    logger,
    step,
  });
  await waitForLoadStateWithLogging({
    page,
    state: "networkidle",
    timeoutMs: Math.min(timeoutMs, 15_000),
    logger,
    step,
  });

  await page.locator("body").waitFor({
    state: "visible",
    timeout: timeoutMs,
  });

  const interactiveContent = page
    .locator(
      'button:visible, a:visible, input:visible, select:visible, [role="button"]:visible, [role="link"]:visible, [role="menuitem"]:visible',
    )
    .first();
  await interactiveContent
    .waitFor({
      state: "visible",
      timeout: Math.min(timeoutMs, 15_000),
    })
    .then(() => {
      logger.info(step, "Visible interactive dashboard content was detected.");
    })
    .catch((error) => {
      logger.warn(
        step,
        "No visible interactive content was detected before the readiness timeout.",
        {
          error: error.message,
        },
      );
    });

  await resetPageZoom(page, logger, step);

  const [title, dimensions] = await Promise.all([
    page.title(),
    readWindowDimensions(page),
  ]);
  logger.info(step, "Dashboard page details captured.", {
    currentUrl: page.url(),
    title,
  });
  logger.info(step, "Browser window and viewport dimensions captured.", {
    dimensions,
  });

  await page
    .screenshot({
      path: screenshotPath,
      fullPage: false,
    })
    .then(() => {
      logger.info(step, "Dashboard verification screenshot saved.", {
        screenshotPath,
      });
    })
    .catch((error) => {
      logger.warn(step, "Could not save dashboard verification screenshot.", {
        screenshotPath,
        error: error.message,
      });
    });

  return {
    title,
    dimensions,
  };
}

module.exports = {
  HEADLESS_VIEWPORT,
  createBrowserLaunchOptions,
  describeBrowserLaunchOptions,
  prepareDashboardPage,
  readWindowDimensions,
  resetPageZoom,
};
