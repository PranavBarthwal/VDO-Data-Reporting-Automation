"use strict";

const path = require("node:path");
const { prepareDashboardPage } = require("../browser-session");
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
} = require("../browser-helpers");

async function waitForNetworkIdle(page, timeoutMs) {
  await page
    .waitForLoadState("networkidle", {
      timeout: Math.min(timeoutMs, 20_000),
    })
    .catch(() => null);
}

async function loginWithCredentialsIfRequired({
  page,
  runtime,
  logger,
}) {
  if (!(await isAuthenticationRequired(page))) {
    logger.info(
      "STEP-03A",
      "Saved VDO.AI authentication session is still valid.",
      {
        currentUrl: page.url(),
      },
    );
    return false;
  }

  if (!runtime.credentials.username || !runtime.credentials.password) {
    throw new Error(
      "VDO.AI authentication has expired. Configure VDO_USERNAME and VDO_PASSWORD in .env for automatic login, or run npm.cmd run setup-auth.",
    );
  }

  logger.info(
    "STEP-03A",
    "Saved VDO.AI authentication has expired; logging in with configured credentials.",
    {
      usernameConfigured: true,
      passwordConfigured: true,
    },
  );

  const username = await findVisibleLocator(
    [
      {
        label: "CSS #login-username",
        locator: page.locator("#login-username"),
      },
      {
        label: 'input[name="username"]',
        locator: page.locator('input[name="username"]'),
      },
    ],
    runtime.stepTimeoutMs,
    "VDO.AI username field",
    logger,
    "STEP-03A",
  );
  const password = await findVisibleLocator(
    [
      {
        label: "CSS #login-password",
        locator: page.locator("#login-password"),
      },
      {
        label: 'input[name="password"]',
        locator: page.locator('input[name="password"]'),
      },
    ],
    runtime.stepTimeoutMs,
    "VDO.AI password field",
    logger,
    "STEP-03A",
  );

  await username.locator.fill(runtime.credentials.username);
  await password.locator.fill(runtime.credentials.password);
  logger.info("STEP-03A", "Filled VDO.AI login fields.");

  const loginButton = await findVisibleLocator(
    [
      {
        label: 'role=button name="Login"',
        locator: page.getByRole("button", {
          name: /^Login$/i,
        }),
      },
      {
        label: 'button text="Login"',
        locator: page.locator("button").filter({
          hasText: /^Login$/i,
        }),
      },
    ],
    runtime.stepTimeoutMs,
    "VDO.AI Login button",
    logger,
    "STEP-03A",
  );

  const loginNavigation = page
    .waitForURL((url) => !/(?:login|signin|sign-in|auth)/i.test(url.href), {
      timeout: runtime.stepTimeoutMs,
    })
    .catch(() => null);
  await clickMatchedLocator({
    match: loginButton,
    timeoutMs: runtime.stepTimeoutMs,
    description: "VDO.AI Login button",
    logger,
    step: "STEP-03A",
  });
  await loginNavigation;
  await waitForNetworkIdle(page, runtime.stepTimeoutMs);

  const mfaField = page.locator(
    'input[autocomplete="one-time-code"], input[name*="otp" i], input[id*="otp" i], input[name*="mfa" i], input[id*="mfa" i]',
  );
  if (await mfaField.first().isVisible().catch(() => false)) {
    throw new Error(
      "VDO.AI requested MFA or a one-time code. Complete it with npm.cmd run setup-auth, then rerun the report.",
    );
  }

  if (await isAuthenticationRequired(page)) {
    throw new Error(
      "Automatic VDO.AI login did not complete. Verify VDO_USERNAME and VDO_PASSWORD, or run npm.cmd run setup-auth.",
    );
  }

  logger.info("STEP-03A", "Automatic VDO.AI login completed.", {
    currentUrl: page.url(),
    title: await page.title(),
  });
  return true;
}

module.exports = {
  id: "vdo",
  displayName: "VDO.AI Unified Reporting",
  defaults: {
    startUrl: "https://dash.vdo.ai/",
    profileDir: ".auth/vdo-profile",
    downloadDir: "downloads/raw",
    logPrefix: "vdo-report",
    fallbackExtension: ".xlsx",
  },

  async run({ page, runtime, logger, runId }) {
    logger.info("STEP-03", "Opening the VDO.AI dashboard.");
    await page.goto(runtime.startUrl, {
      waitUntil: "domcontentloaded",
      timeout: runtime.stepTimeoutMs,
    });
    await waitForNetworkIdle(page, runtime.stepTimeoutMs);
    await loginWithCredentialsIfRequired({
      page,
      runtime,
      logger,
    });

    await prepareDashboardPage({
      page,
      logger,
      step: "STEP-03",
      timeoutMs: runtime.stepTimeoutMs,
      screenshotPath: path.join(
        runtime.logDir,
        `dashboard-loaded-${runId}.png`,
      ),
    });

    if (await isAuthenticationRequired(page)) {
      throw new Error(
        "VDO.AI authentication is still required after the login fallback.",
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
        timeoutMs: runtime.stepTimeoutMs,
        description: "Stats sidebar item",
        logger,
        step: "STEP-04",
      });
      unifiedMatch = await findVisibleLocator(
        unifiedReportingCandidates(page),
        runtime.stepTimeoutMs,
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
          timeout: runtime.stepTimeoutMs,
        })
        .catch(() => null);
      await clickMatchedLocator({
        match: unifiedMatch,
        timeoutMs: runtime.stepTimeoutMs,
        description: "Unified Reporting sidebar item",
        logger,
        step: "STEP-04",
      });
      await unifiedNavigation;
      await page
        .waitForLoadState("networkidle", {
          timeout: Math.min(runtime.stepTimeoutMs, 15_000),
        })
        .catch(() => null);
      logger.info("STEP-04", "Unified Reporting opened.", {
        currentUrl: page.url(),
        selector: unifiedMatch.label,
      });
    }

    await clickGenerateReport({
      candidates: generateReportCandidates(page),
      timeoutMs: runtime.stepTimeoutMs,
      logger,
      step: "STEP-05",
    });
    logger.info(
      "STEP-05",
      "Generate Report handler invoked; waiting for Save & Export as confirmation.",
      { timeoutMs: runtime.reportTimeoutMs },
    );

    const saveExport = await findVisibleLocator(
      saveExportCandidates(page),
      runtime.reportTimeoutMs,
      "Save & Export button",
      logger,
      "STEP-06",
    );
    logger.info("STEP-06", "Generated report is ready.", {
      selector: saveExport.label,
    });
    await clickMatchedLocator({
      match: saveExport,
      timeoutMs: runtime.stepTimeoutMs,
      description: "Save & Export button",
      logger,
      step: "STEP-06",
    });

    const excelExport = await findVisibleLocator(
      exportExcelCandidates(page),
      runtime.stepTimeoutMs,
      "Export as Excel option",
      logger,
      "STEP-07",
    );
    logger.info("STEP-07", "Export as Excel option is visible.", {
      selector: excelExport.label,
    });

    const downloadPromise = page.waitForEvent("download", {
      timeout: runtime.downloadTimeoutMs,
    });
    await clickMatchedLocator({
      match: excelExport,
      timeoutMs: runtime.stepTimeoutMs,
      description: "Export as Excel option",
      logger,
      step: "STEP-07",
    });
    logger.info(
      "STEP-07",
      "Clicked Export as Excel; waiting for the download.",
      { timeoutMs: runtime.downloadTimeoutMs },
    );

    return {
      page,
      download: await downloadPromise,
    };
  },
};
