"use strict";

const { prepareDashboardPage } = require("../browser-session");
const {
  clickMatchedLocator,
  findVisibleLocator,
} = require("../browser-helpers");

const LOGIN_URL = /(?:analytics|products)\.highr\.ai\/(?:login|auth)/i;
const PRODUCTS_URL = /products\.highr\.ai\/(?:sso-)?dashboard/i;
const ANALYTICS_URL = /analytics\.highr\.ai\/dashboard/i;

function activePage(context, preferred) {
  if (preferred && !preferred.isClosed()) return preferred;
  return [...context.pages()].reverse().find((candidate) => !candidate.isClosed());
}

async function waitForLivePage(context, preferred, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const page = activePage(context, preferred);
    if (page) return page;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error("Datawrkzz closed the browser page during authentication.");
}

async function hasVisible(locator) {
  return locator.first().isVisible().catch(() => false);
}

async function isTwoFactorPage(page) {
  const otpInput = page.locator(
    'input[autocomplete="one-time-code"], input[name*="otp" i], input[id*="otp" i], input[name*="code" i], input[id*="code" i], input[inputmode="numeric"]',
  );
  if (await hasVisible(otpInput)) return true;
  return hasVisible(
    page.getByText(
      /verification code|two[- ]factor|\b2fa\b|one[- ]time|security code/i,
    ),
  );
}

async function waitForAuthenticatedPage(context, page, runtime, logger) {
  const deadline = Date.now() + runtime.authTimeoutMs;
  while (Date.now() < deadline) {
    page = activePage(context, page);
    if (page) {
      const url = page.url();
      if (PRODUCTS_URL.test(url) || ANALYTICS_URL.test(url)) return page;
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  logger.warn("AUTH-03", "Timed out waiting for Datawrkzz authentication.", {
    timeoutMs: runtime.authTimeoutMs,
  });
  throw new Error(
    `Datawrkzz authentication was not completed within ${runtime.authTimeoutMs} ms.`,
  );
}

async function ensureAuthenticated(context, initialPage, runtime, logger) {
  let page = activePage(context, initialPage);
  if (page && (PRODUCTS_URL.test(page.url()) || ANALYTICS_URL.test(page.url()))) {
    logger.info("AUTH-01", "Datawrkzz is already logged in for this browser run.", {
      currentUrl: page.url(),
    });
    return page;
  }

  const email = page.locator('input[type="email"], input[name="email"]').first();
  const password = page.locator('input[type="password"]').first();
  if (!(await hasVisible(email)) || !(await hasVisible(password))) {
    if (await isTwoFactorPage(page)) {
      return handleTwoFactor(context, page, runtime, logger);
    }
    throw new Error(`Datawrkzz login form was not found at ${page.url()}.`);
  }
  if (!runtime.credentials.username || !runtime.credentials.password) {
    throw new Error(
      "Datawrkzz is logged out. Set DATAWRKZZ_USERNAME and DATAWRKZZ_PASSWORD in .env.",
    );
  }

  logger.info("AUTH-01", "Datawrkzz is logged out; signing in with .env credentials.", {
    currentUrl: page.url(),
  });
  await email.fill(runtime.credentials.username);
  await password.fill(runtime.credentials.password);
  const login = await findVisibleLocator(
    [
      {
        label: 'role=button name="Login to my account"',
        locator: page.getByRole("button", { name: /login to my account/i }),
      },
      {
        label: 'role=button name contains "Login"',
        locator: page.getByRole("button", { name: /log ?in/i }),
      },
      {
        label: 'button[type="submit"]',
        locator: page.locator('button[type="submit"]'),
      },
    ],
    runtime.stepTimeoutMs,
    "Datawrkzz login button",
    logger,
    "AUTH-02",
  );
  const popupPromise = context.waitForEvent("page", {
    timeout: runtime.stepTimeoutMs,
  }).catch(() => null);
  await clickMatchedLocator({
    match: login,
    timeoutMs: runtime.stepTimeoutMs,
    description: "Datawrkzz login button",
    logger,
    step: "AUTH-02",
  });
  const popup = await popupPromise;
  page = await waitForLivePage(context, popup || page, runtime.stepTimeoutMs);
  await page.waitForLoadState("domcontentloaded", {
    timeout: runtime.stepTimeoutMs,
  }).catch(() => null);

  if (PRODUCTS_URL.test(page.url()) || ANALYTICS_URL.test(page.url())) {
    logger.info("AUTH-03", "Datawrkzz credential login completed.", {
      currentUrl: page.url(),
    });
    return page;
  }
  if (await isTwoFactorPage(page)) {
    return handleTwoFactor(context, page, runtime, logger);
  }
  if (LOGIN_URL.test(page.url()) || (await hasVisible(password))) {
    throw new Error("Datawrkzz credential login did not succeed. Check the credentials in .env.");
  }
  return waitForAuthenticatedPage(context, page, runtime, logger);
}

async function handleTwoFactor(context, page, runtime, logger) {
  if (runtime.headless) {
    throw new Error(
      "Datawrkzz requires 2FA. Run with HEADLESS=false and enter the verification code in the visible browser. No Datawrkzz session data is stored.",
    );
  }
  logger.info(
    "AUTH-03",
    "Datawrkzz requires 2FA. Enter the verification code in the visible browser; automation will continue after login.",
    { timeoutMs: runtime.authTimeoutMs, sessionPersistence: "ephemeral" },
  );
  return waitForAuthenticatedPage(context, page, runtime, logger);
}

async function openAnalytics(context, page, runtime, logger) {
  if (ANALYTICS_URL.test(page.url())) return page;
  if (!PRODUCTS_URL.test(page.url())) {
    await page.goto("https://products.highr.ai/sso-dashboard", {
      waitUntil: "domcontentloaded",
      timeout: runtime.stepTimeoutMs,
    });
  }
  const connect = await findVisibleLocator(
    [
      {
        label: 'Analytics card link/button named "Connect"',
        locator: page
          .locator('div, section, article')
          .filter({ hasText: /Analytics/i })
          .getByRole("link", { name: /^Connect$/i }),
      },
      {
        label: 'role=button name="Connect"',
        locator: page.getByRole("button", { name: /^Connect$/i }),
      },
      {
        label: 'role=link name="Connect"',
        locator: page.getByRole("link", { name: /^Connect$/i }),
      },
    ],
    runtime.stepTimeoutMs,
    "Analytics Connect button",
    logger,
    "FLOW-01",
  );
  const popupPromise = context.waitForEvent("page", {
    timeout: runtime.stepTimeoutMs,
  }).catch(() => null);
  await clickMatchedLocator({
    match: connect,
    timeoutMs: runtime.stepTimeoutMs,
    description: "Analytics Connect button",
    logger,
    step: "FLOW-01",
  });
  const popup = await popupPromise;
  page = await waitForLivePage(context, popup || page, runtime.stepTimeoutMs);
  await page.waitForURL(ANALYTICS_URL, {
    timeout: runtime.stepTimeoutMs,
  }).catch(() => null);
  if (!ANALYTICS_URL.test(page.url())) {
    throw new Error(`Analytics dashboard did not open. Current URL: ${page.url()}`);
  }
  return page;
}

async function selectMaterialOption(page, trigger, optionName, runtime, logger, step, description) {
  const match = { locator: trigger, label: description };
  await clickMatchedLocator({
    match,
    timeoutMs: runtime.stepTimeoutMs,
    description,
    logger,
    step,
  });
  const option = await findVisibleLocator(
    [
      {
        label: `role=option name="${optionName}"`,
        locator: page.getByRole("option", { name: new RegExp(`^${optionName}$`, "i") }),
      },
      {
        label: `mat-option text="${optionName}"`,
        locator: page.locator("mat-option").filter({ hasText: new RegExp(`^\\s*${optionName}\\s*$`, "i") }),
      },
    ],
    runtime.stepTimeoutMs,
    `${optionName} option`,
    logger,
    step,
  );
  await clickMatchedLocator({
    match: option,
    timeoutMs: runtime.stepTimeoutMs,
    description: `${optionName} option`,
    logger,
    step,
  });
}

const partner = {
  id: "datawrkzz",
  displayName: "Datawrkzz Analytics",
  defaults: {
    startUrl: "https://analytics.highr.ai/login",
    downloadDir: "downloads/datawrkzz/raw",
    logPrefix: "datawrkzz-report",
    fallbackExtension: ".xlsx",
  },

  async run({ context, page, runtime, logger, runId, logDir }) {
    page = await ensureAuthenticated(context, page, runtime, logger);
    page = await openAnalytics(context, page, runtime, logger);
    page.setDefaultTimeout(runtime.stepTimeoutMs);
    await prepareDashboardPage({
      page,
      logger,
      step: "FLOW-02",
      timeoutMs: runtime.stepTimeoutMs,
      screenshotPath: require("node:path").join(logDir, `datawrkzz-dashboard-loaded-${runId}.png`),
    });

    const selects = page.locator("mat-select");
    const timeRange = selects.filter({ has: page.locator('[aria-label*="time" i]') }).first();
    const timeTrigger = (await timeRange.count()) ? timeRange : selects.first();
    await selectMaterialOption(page, timeTrigger, "Month To Date", runtime, logger, "FLOW-03", "Time Range dropdown");

    const dimensionTrigger = page.locator("mat-select.mat-select-multiple").first();
    await selectMaterialOption(page, dimensionTrigger, "Sites", runtime, logger, "FLOW-04", "Dimension dropdown");
    await page.keyboard.press("Escape").catch(() => null);

    const excel = await findVisibleLocator(
      [
        { label: "div.excel-icon a", locator: page.locator("div.excel-icon a") },
        { label: 'role=button name contains "Excel"', locator: page.getByRole("button", { name: /excel/i }) },
        { label: 'role=link name contains "Excel"', locator: page.getByRole("link", { name: /excel/i }) },
        { label: 'accessible label/title contains "Excel"', locator: page.locator('[aria-label*="excel" i], [title*="excel" i]') },
      ],
      runtime.stepTimeoutMs,
      "Excel export button",
      logger,
      "FLOW-05",
    );
    const downloadPromise = page.waitForEvent("download", {
      timeout: runtime.downloadTimeoutMs,
    });
    await clickMatchedLocator({
      match: excel,
      timeoutMs: runtime.stepTimeoutMs,
      description: "Excel export button",
      logger,
      step: "FLOW-05",
    });
    return { page, download: await downloadPromise };
  },
};

module.exports = partner;
