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
              logger.info(step, `Found visible and enabled ${description}.`, {
                selector: match.label,
              });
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
  const suffix = lastError ? ` Last error: ${lastError.message}` : "";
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
  await waitUntilVisibleAndEnabled(match.locator, timeoutMs, description);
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

module.exports = {
  clickMatchedLocator,
  findVisibleLocator,
};
