"use strict";

async function isVisibleAndEnabled(locator) {
  const [visible, enabled] = await Promise.all([
    locator.isVisible().catch(() => false),
    locator.isEnabled().catch(() => false),
  ]);
  return visible && enabled;
}

async function waitUntilVisibleAndEnabled(locator, timeoutMs, description) {
  const deadline = Date.now() + timeoutMs;

  while (Date.now() < deadline) {
    if (await isVisibleAndEnabled(locator)) return;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }

  throw new Error(
    `${description} did not become visible and enabled within ${timeoutMs} ms.`,
  );
}

async function findVisibleLocator(
  candidates,
  timeoutMs,
  description,
  logger,
  step,
) {
  const deadline = Date.now() + timeoutMs;
  let lastError;

  while (Date.now() < deadline) {
    for (const candidate of candidates) {
      try {
        const count = Math.min(await candidate.locator.count(), 20);
        for (let index = 0; index < count; index += 1) {
          const locator = candidate.locator.nth(index);
          if (await isVisibleAndEnabled(locator)) {
            const match = {
              locator,
              label: `${candidate.label} (match ${index + 1}/${count})`,
            };
            if (logger && step) {
              logger.info(
                step,
                `Found visible and enabled ${description}.`,
                {
                  selector: match.label,
                },
              );
            }
            return match;
          }
        }
      } catch (error) {
        lastError = error;
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }

  const suffix = lastError ? ` Last error: ${lastError.message}` : "";
  if (logger && step) {
    logger.warn(
      step,
      `${description} was not found visible and enabled before the timeout.`,
      {
        timeoutMs,
        lastError: lastError ? lastError.message : null,
      },
    );
  }
  throw new Error(`Could not find visible ${description}.${suffix}`);
}

async function clickMatchedLocator({
  match,
  timeoutMs,
  description,
  logger,
  step,
  useDomClick = false,
}) {
  logger.info(step, `Scrolling ${description} into view.`, {
    selector: match.label,
  });
  await match.locator.scrollIntoViewIfNeeded({ timeout: timeoutMs });
  logger.info(step, `Waiting for ${description} to be visible and enabled.`, {
    selector: match.label,
  });
  await waitUntilVisibleAndEnabled(
    match.locator,
    timeoutMs,
    description,
  );
  logger.info(step, `Attempting to click ${description}.`, {
    selector: match.label,
    clickMethod: useDomClick ? "HTMLElement.click()" : "Playwright mouse",
  });
  if (useDomClick) {
    await match.locator.evaluate((element) => {
      element.focus();
      element.click();
    });
  } else {
    await match.locator.click({ timeout: timeoutMs });
  }
  logger.info(step, `Clicked ${description}.`, {
    selector: match.label,
    clickMethod: useDomClick ? "HTMLElement.click()" : "Playwright mouse",
  });
  return match.locator;
}

async function clickFirstVisible({
  candidates,
  timeoutMs,
  description,
  logger,
  step,
}) {
  logger.info(step, `Looking for ${description}.`);
  const match = await findVisibleLocator(
    candidates,
    timeoutMs,
    description,
    logger,
    step,
  );
  return clickMatchedLocator({
    match,
    timeoutMs,
    description,
    logger,
    step,
  });
}

async function waitForGenerateReportHandler({
  locator,
  timeoutMs,
  logger,
  step,
}) {
  const deadline = Date.now() + timeoutMs;
  let lastState;
  let lastError;

  logger.info(
    step,
    "Waiting for the VDO.AI tableRender handler to be attached to Generate Report.",
    {
      timeoutMs,
    },
  );

  while (Date.now() < deadline) {
    try {
      lastState = await locator.evaluate((element) => ({
        documentReadyState: document.readyState,
        elementConnected: element.isConnected,
        inlineHandlerReady: typeof element.onclick === "function",
        tableRenderReady: typeof globalThis.tableRender === "function",
      }));

      if (
        lastState.documentReadyState === "complete" &&
        lastState.elementConnected &&
        lastState.inlineHandlerReady &&
        lastState.tableRenderReady
      ) {
        logger.info(
          step,
          "Generate Report handler is attached and ready.",
          lastState,
        );
        return lastState;
      }
    } catch (error) {
      lastError = error;
    }

    await new Promise((resolve) => setTimeout(resolve, 250));
  }

  throw new Error(
    `Generate Report is visible, but its tableRender handler was not ready within ${timeoutMs} ms. Last state: ${JSON.stringify(lastState)}. Last error: ${lastError ? lastError.message : "none"}`,
  );
}

async function clickGenerateReport({
  candidates,
  timeoutMs,
  logger,
  step,
}) {
  const description = "Generate Report button";
  logger.info(step, `Looking for ${description}.`);
  const match = await findVisibleLocator(
    candidates,
    timeoutMs,
    description,
    logger,
    step,
  );
  await waitForGenerateReportHandler({
    locator: match.locator,
    timeoutMs,
    logger,
    step,
  });
  return clickMatchedLocator({
    match,
    timeoutMs,
    description,
    logger,
    step,
    useDomClick: true,
  });
}

async function isAuthenticationRequired(page) {
  const url = page.url().toLowerCase();
  if (/(login|signin|sign-in|auth)/.test(url)) return true;

  const passwordField = page.locator('input[type="password"]').first();
  return passwordField.isVisible().catch(() => false);
}

function searchScopes(page) {
  if (typeof page.frames !== "function") {
    return [{ scope: page, label: "current frame" }];
  }

  return page.frames().map((frame, index) => ({
    scope: frame,
    label: index === 0 ? "main frame" : `child frame ${index}`,
  }));
}

function scopedCandidates(page, createCandidates) {
  return searchScopes(page).flatMap(({ scope, label }) =>
    createCandidates(scope).map((candidate) => ({
      label: `${candidate.label} in ${label}`,
      locator: candidate.locator,
    })),
  );
}

function statsCandidates(page) {
  return scopedCandidates(page, (scope) => [
    {
      label: 'role=button name="Stats"',
      locator: scope.getByRole("button", { name: /^Stats$/i }),
    },
    {
      label: 'text="Stats"',
      locator: scope.getByText(/^Stats$/i, { exact: true }),
    },
    {
      label: 'accessible label or title contains "Stats"',
      locator: scope.locator(
        '[aria-label*="Stats" i], [title*="Stats" i]',
      ),
    },
    {
      label: 'CSS text fallback for "Stats"',
      locator: scope.locator(
        'a:has-text("Stats"), button:has-text("Stats"), [role="button"]:has-text("Stats"), div:has-text("Stats")',
      ),
    },
  ]);
}

function unifiedReportingCandidates(page) {
  return scopedCandidates(page, (scope) => [
    {
      label: 'role=link name="Unified Reporting"',
      locator: scope.getByRole("link", { name: /^Unified Reporting$/i }),
    },
    {
      label: 'text="Unified Reporting"',
      locator: scope.getByText(/^Unified Reporting$/i, { exact: true }),
    },
    {
      label: 'accessible label or title contains "Unified Reporting"',
      locator: scope.locator(
        '[aria-label*="Unified Reporting" i], [title*="Unified Reporting" i]',
      ),
    },
    {
      label: 'href contains unified reporting route',
      locator: scope.locator(
        'a[href*="reporting.php"][href*="type=unified"], a[href*="reporting.php"][href*="utype=unified"]',
      ),
    },
  ]);
}

function generateReportCandidates(page) {
  return scopedCandidates(page, (scope) => [
    {
      label: 'CSS button#show-table',
      locator: scope.locator("button#show-table"),
    },
    {
      label: 'role=button name="Generate Report"',
      locator: scope.getByRole("button", { name: /^Generate Report$/i }),
    },
    {
      label: 'text="Generate Report"',
      locator: scope.getByText(/^Generate Report$/i, { exact: true }),
    },
    {
      label: 'accessible label or title contains "Generate Report"',
      locator: scope.locator(
        '[aria-label*="Generate Report" i], [title*="Generate Report" i]',
      ),
    },
    {
      label: 'CSS button text fallback for "Generate Report"',
      locator: scope.locator(
        'button:has-text("Generate Report"), a:has-text("Generate Report"), [role="button"]:has-text("Generate Report")',
      ),
    },
  ]);
}

function saveExportCandidates(page) {
  const exactText = /^\s*Save\s*(?:&|and)\s*Export\s*$/i;

  return scopedCandidates(page, (scope) => {
    const vTextLabel = scope.locator("div.v-text").filter({
      hasText: exactText,
    });

    return [
      {
        label: 'clickable ancestor of div.v-text="Save & Export"',
        locator: vTextLabel.locator(
          "xpath=ancestor::*[self::button or self::a or @role='button' or contains(concat(' ', normalize-space(@class), ' '), ' v-btn ')][1]",
        ),
      },
      {
        label: 'div.v-text="Save & Export"',
        locator: vTextLabel,
      },
      {
        label: 'role=button name contains "Save & Export"',
        locator: scope.getByRole("button", {
          name: /Save\s*(?:&|and)\s*Export/i,
        }),
      },
      {
        label: 'accessible label or title contains "Save & Export"',
        locator: scope.locator(
          '[aria-label*="Save & Export" i], [aria-label*="Save and Export" i], [title*="Save & Export" i], [title*="Save and Export" i]',
        ),
      },
      {
        label: 'exact text="Save & Export"',
        locator: scope.getByText(exactText),
      },
      {
        label: 'CSS text fallback for "Save & Export"',
        locator: scope.locator(
          'button:has-text("Save & Export"), a:has-text("Save & Export"), [role="button"]:has-text("Save & Export")',
        ),
      },
    ];
  });
}

function exportExcelCandidates(page) {
  return scopedCandidates(page, (scope) => [
    {
      label: 'role=menuitem name contains "Export as Excel"',
      locator: scope.getByRole("menuitem", { name: /Export as Excel/i }),
    },
    {
      label: 'role=button name contains "Export as Excel"',
      locator: scope.getByRole("button", { name: /Export as Excel/i }),
    },
    {
      label: 'accessible label or title contains "Export as Excel"',
      locator: scope.locator(
        '[aria-label*="Export as Excel" i], [title*="Export as Excel" i]',
      ),
    },
    {
      label: 'exact text="Export as Excel"',
      locator: scope.getByText(/^\s*Export as Excel\s*$/i),
    },
    {
      label: 'CSS text fallback for "Export as Excel"',
      locator: scope.locator(
        'button:has-text("Export as Excel"), a:has-text("Export as Excel"), li:has-text("Export as Excel"), [role="button"]:has-text("Export as Excel")',
      ),
    },
  ]);
}

module.exports = {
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
};
