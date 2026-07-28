"use strict";

const path = require("node:path");
const { prepareDashboardPage } = require("../browser-session");
const {
  clickMatchedLocator,
  findVisibleLocator,
} = require("../browser-helpers");

const TIME_RANGE_VALUES =
  /^(?:Last 7 Days|Previous Month|Month To Date|Yesterday|Today|Custom Date)$/i;

async function waitForNetworkIdle(page, timeoutMs) {
  await page
    .waitForLoadState("networkidle", {
      timeout: Math.min(timeoutMs, 20_000),
    })
    .catch(() => null);
}

async function findLoginForm(page, timeoutMs) {
  const email = page.locator('input[name="email"]');
  const password = page.locator('input[name="password"]');
  const emailIsVisible = await email.isVisible().catch(() => false);
  if (!/\/login(?:[/?#]|$)/i.test(page.url()) && !emailIsVisible) {
    return null;
  }

  const visible = emailIsVisible || (await email
    .waitFor({
      state: "visible",
      timeout: Math.min(timeoutMs, 5_000),
    })
    .then(() => true)
    .catch(() => false));

  return visible ? { email, password } : null;
}

async function loginIfRequired({ page, runtime, logger }) {
  const loginForm = await findLoginForm(page, runtime.stepTimeoutMs);
  if (!loginForm) {
    logger.info(
      "HIGHR-02",
      "Highr login form is not present; continuing with the saved authenticated session.",
      { currentUrl: page.url() },
    );
    return;
  }

  if (!runtime.credentials.username || !runtime.credentials.password) {
    throw new Error(
      "Highr authentication is required. Configure HIGHR_USERNAME and HIGHR_PASSWORD in .env.",
    );
  }

  logger.info("HIGHR-02", "Highr login is required; filling credentials.", {
    usernameConfigured: true,
    passwordConfigured: true,
  });
  await loginForm.email.fill(runtime.credentials.username);
  await loginForm.password.fill(runtime.credentials.password);

  const loginButton = await findVisibleLocator(
    [
      {
        label: 'role=button name="Login to my account"',
        locator: page.getByRole("button", {
          name: /^Login to my account$/i,
        }),
      },
      {
        label: 'button text="Login to my account"',
        locator: page.locator("button").filter({
          hasText: /^Login to my account$/i,
        }),
      },
    ],
    runtime.stepTimeoutMs,
    "Highr login button",
    logger,
    "HIGHR-02",
  );

  const loginNavigation = page
    .waitForURL((url) => !/\/login(?:[/?#]|$)/i.test(url.href), {
      timeout: runtime.stepTimeoutMs,
    })
    .catch(() => null);
  await clickMatchedLocator({
    match: loginButton,
    timeoutMs: runtime.stepTimeoutMs,
    description: "Highr login button",
    logger,
    step: "HIGHR-02",
  });
  await loginNavigation;
  await waitForNetworkIdle(page, runtime.stepTimeoutMs);

  if (await findLoginForm(page, 2_000)) {
    throw new Error(
      "Highr login did not complete. Verify HIGHR_USERNAME and HIGHR_PASSWORD.",
    );
  }

  logger.info("HIGHR-02", "Highr login completed.", {
    currentUrl: page.url(),
    title: await page.title(),
  });
}

async function openAnalyticsDashboard({ page, context, runtime, logger }) {
  if (/analytics\.highr\.ai\/dashboard/i.test(page.url())) return page;

  if (!/products\.highr\.ai\/sso-dashboard/i.test(page.url())) {
    await page.waitForURL(
      /(?:products\.highr\.ai\/sso-dashboard|analytics\.highr\.ai\/dashboard)/i,
      { timeout: runtime.stepTimeoutMs },
    );
  }
  if (/analytics\.highr\.ai\/dashboard/i.test(page.url())) return page;

  logger.info(
    "HIGHR-03",
    "Finding Analytics in Active Products and opening Connect.",
  );
  const connect = await findVisibleLocator(
    [
      {
        label: "Analytics Connect link by href and class",
        locator: page.locator(
          'a.connect-button[href*="analytics.highr.ai/login"]',
        ),
      },
      {
        label: 'role=link name="Connect"',
        locator: page.getByRole("link", { name: /^Connect$/i }),
      },
    ],
    runtime.stepTimeoutMs,
    "Analytics Connect link",
    logger,
    "HIGHR-03",
  );

  const popupPromise = context
    .waitForEvent("page", { timeout: runtime.stepTimeoutMs })
    .catch(() => null);
  await clickMatchedLocator({
    match: connect,
    timeoutMs: runtime.stepTimeoutMs,
    description: "Analytics Connect link",
    logger,
    step: "HIGHR-03",
  });
  const popup = await popupPromise;
  const dashboardPage = popup || page;
  await dashboardPage.waitForURL(/analytics\.highr\.ai\/dashboard/i, {
    timeout: runtime.stepTimeoutMs,
  });
  await waitForNetworkIdle(dashboardPage, runtime.stepTimeoutMs);
  logger.info("HIGHR-03", "Highr Analytics dashboard opened.", {
    currentUrl: dashboardPage.url(),
    title: await dashboardPage.title(),
  });
  return dashboardPage;
}

async function selectSingleOption({
  page,
  trigger,
  optionName,
  runtime,
  logger,
  step,
  description,
}) {
  await clickMatchedLocator({
    match: trigger,
    timeoutMs: runtime.stepTimeoutMs,
    description,
    logger,
    step,
  });
  const option = await findVisibleLocator(
    [
      {
        label: `role=option name="${optionName}"`,
        locator: page.getByRole("option", {
          name: optionName,
          exact: true,
        }),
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

async function selectMonthToDate({ page, runtime, logger }) {
  const timeRange = await findVisibleLocator(
    [
      {
        label: "time-range combobox by known selected value",
        locator: page.locator("mat-select").filter({
          hasText: TIME_RANGE_VALUES,
        }),
      },
    ],
    runtime.stepTimeoutMs,
    "Time Range dropdown",
    logger,
    "HIGHR-05",
  );
  const currentValue = (await timeRange.locator.textContent())
    .trim()
    .replace(/\s+/g, " ");

  if (/^Month To Date$/i.test(currentValue)) {
    logger.info("HIGHR-05", "Time Range is already Month To Date.");
    return;
  }

  await selectSingleOption({
    page,
    trigger: timeRange,
    optionName: "Month To Date",
    runtime,
    logger,
    step: "HIGHR-05",
    description: "Time Range dropdown",
  });
  await waitForNetworkIdle(page, runtime.stepTimeoutMs);
  logger.info("HIGHR-05", "Time Range changed to Month To Date.");
}

async function selectSitesDimension({ page, runtime, logger }) {
  const dimension = await findVisibleLocator(
    [
      {
        label: "table dimension multi-select",
        locator: page.locator("mat-select.mat-select-multiple"),
      },
    ],
    runtime.stepTimeoutMs,
    "table dimension dropdown",
    logger,
    "HIGHR-06",
  );
  const currentValue = (await dimension.locator.textContent())
    .trim()
    .replace(/\s+/g, " ");
  if (/^Sites$/i.test(currentValue)) {
    logger.info("HIGHR-06", "Table dimension is already Sites.");
    return;
  }

  await clickMatchedLocator({
    match: dimension,
    timeoutMs: runtime.stepTimeoutMs,
    description: "table dimension dropdown",
    logger,
    step: "HIGHR-06",
  });

  const dateOption = await findVisibleLocator(
    [
      {
        label: 'role=option name="Date"',
        locator: page.getByRole("option", {
          name: "Date",
          exact: true,
        }),
      },
    ],
    runtime.stepTimeoutMs,
    "Date dimension option",
    logger,
    "HIGHR-06",
  );
  const sitesOption = await findVisibleLocator(
    [
      {
        label: 'role=option name="Sites"',
        locator: page.getByRole("option", {
          name: "Sites",
          exact: true,
        }),
      },
    ],
    runtime.stepTimeoutMs,
    "Sites dimension option",
    logger,
    "HIGHR-06",
  );

  if ((await dateOption.locator.getAttribute("aria-selected")) === "true") {
    await clickMatchedLocator({
      match: dateOption,
      timeoutMs: runtime.stepTimeoutMs,
      description: "Date dimension option",
      logger,
      step: "HIGHR-06",
    });
  }
  if ((await sitesOption.locator.getAttribute("aria-selected")) !== "true") {
    await clickMatchedLocator({
      match: sitesOption,
      timeoutMs: runtime.stepTimeoutMs,
      description: "Sites dimension option",
      logger,
      step: "HIGHR-06",
    });
  }

  await page.keyboard.press("Escape");
  await waitForNetworkIdle(page, runtime.stepTimeoutMs);
  const selectedValue = (await dimension.locator.textContent())
    .trim()
    .replace(/\s+/g, " ");
  if (!/^Sites$/i.test(selectedValue)) {
    throw new Error(
      `Expected the Highr table dimension to be Sites, but found "${selectedValue}".`,
    );
  }
  logger.info("HIGHR-06", "Table dimension changed from Date to Sites.");
}

module.exports = {
  id: "highr",
  displayName: "Highr Analytics",
  defaults: {
    startUrl: "https://analytics.highr.ai/login",
    profileDir: ".auth/highr-profile",
    downloadDir: "downloads/highr/raw",
    logPrefix: "highr-report",
    fallbackExtension: ".csv",
  },

  async run({ page, context, runtime, logger, runId }) {
    logger.info("HIGHR-01", "Opening Highr Analytics.", {
      url: runtime.startUrl,
    });
    await page.goto(runtime.startUrl, {
      waitUntil: "domcontentloaded",
      timeout: runtime.stepTimeoutMs,
    });
    await waitForNetworkIdle(page, runtime.stepTimeoutMs);

    await loginIfRequired({ page, runtime, logger });
    page = await openAnalyticsDashboard({
      page,
      context,
      runtime,
      logger,
    });
    page.setDefaultTimeout(runtime.stepTimeoutMs);

    await prepareDashboardPage({
      page,
      logger,
      step: "HIGHR-04",
      timeoutMs: runtime.stepTimeoutMs,
      screenshotPath: path.join(
        runtime.logDir,
        `dashboard-loaded-highr-${runId}.png`,
      ),
    });

    await selectMonthToDate({ page, runtime, logger });
    await selectSitesDimension({ page, runtime, logger });

    const excelExport = await findVisibleLocator(
      [
        {
          label: "Highr Excel export anchor",
          locator: page.locator("div.excel-icon a"),
        },
        {
          label: "clickable ancestor of Highr Excel icon",
          locator: page
            .locator('img[src*="excel-icon"]')
            .locator("xpath=ancestor::a[1]"),
        },
      ],
      runtime.stepTimeoutMs,
      "Highr Excel export control",
      logger,
      "HIGHR-07",
    );

    const downloadPromise = page.waitForEvent("download", {
      timeout: runtime.downloadTimeoutMs,
    });
    await clickMatchedLocator({
      match: excelExport,
      timeoutMs: runtime.stepTimeoutMs,
      description: "Highr Excel export control",
      logger,
      step: "HIGHR-07",
    });
    logger.info("HIGHR-07", "Excel export requested; waiting for download.", {
      timeoutMs: runtime.downloadTimeoutMs,
    });

    return {
      page,
      download: await downloadPromise,
    };
  },
};
