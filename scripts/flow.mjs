// Drives the whole story in a browser against the mock Jira: load the sample, recall the
// decision, answer every ticket (one by keyboard, one with a double click), close.
import { chromium } from 'playwright-core';
import { preview } from 'vite';

const server = await preview({ configFile: new URL('../vite.mock.config.ts', import.meta.url).pathname, preview: { port: 5197, strictPort: true }, logLevel: 'error' });
const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : { channel: 'chrome' });
const page = await browser.newPage({ viewport: { width: 1040, height: 900 } });
page.setDefaultTimeout(8000);
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
const button = (name) => page.getByRole('button', { name });
const see = (text) => page.getByText(text).first().waitFor();
const check = (ok, what) => {
  if (!ok) throw new Error(`Failed: ${what}`);
  console.log(`ok  ${what}`);
};

try {
  await page.goto('http://localhost:5197/?scene=empty');
  await button('Load a sample project story').click();
  await button('Create 14 tickets in SHOP').dblclick();
  await see('The sample story is in place: 14 tickets.');
  check(true, 'sample loaded after a double click');

  await button(/Recall the sample decision/).click();
  await button('Trace what is built on it').click();
  await see('Check the trace');
  check((await page.locator('.headline').innerText()) === 'Jira shows 4 linked tickets. Red Tag found 8.', 'headline is counted');
  check((await page.getByText('Import the old supplier list').count()) === 0, 'the lookalike key is not in the trace');
  await button('Start the recall').dblclick();
  await see('0 of 9 answered');
  check(await button('Close recall').isDisabled(), 'close is refused while tickets are open');
  check((await page.locator('section.group h2').first().innerText()).startsWith('Escaped'), 'escaped comes first');

  await button(/^Not affected: SHOP-4/).focus();
  await page.keyboard.press('Enter');
  check(await page.evaluate(() => document.activeElement?.tagName === 'TEXTAREA'), 'the note takes focus');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Enter');
  await see('Say why this ticket is not affected.');
  check(true, 'a reason is required');
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.type('Checked by keyboard only');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Enter');
  await see('1 of 9 answered');
  check(true, 'answered by keyboard');

  for (let n = 2; n <= 8; n += 1) {
    await button(/^Reworked: /).first().click();
    await page.getByLabel('What changed in this ticket?').fill('Uses the cookie');
    await button('Mark reworked').dblclick();
    await see(`${n} of 9 answered`);
  }
  await button(/^Not related: /).click();
  await see('9 of 9 answered');
  await button('Close recall').click();
  await see('Closed by Priya Shah.');
  await page.getByText('History (').click();
  check((await page.locator('.history li').count()) === 11, 'history holds one entry per step, double clicks included');
  await button('Back to all recalls').click();
  await page.locator('.is-closed').waitFor();
  check(true, 'the closed recall is in the list');
  await page.goto('http://localhost:5197/?scene=quota');
  await see("Red Tag has reached today's free limit on this site. It resets at 00:00 UTC.");
  check(true, 'the daily limit is explained');

  check(errors.length === 0, 'no page errors');
} catch (e) {
  console.error(e.message.split('\n').slice(0, 4).join('\n'), errors);
  process.exitCode = 1;
}
await browser.close();
await server.close();
