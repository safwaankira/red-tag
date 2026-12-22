// Renders every mock screen in light and dark, saves screenshots, and fails on page errors,
// sideways scrolling or missing text. Usage: node scripts/shots.mjs [folder]
import { mkdirSync } from 'node:fs';
import { chromium } from 'playwright-core';
import { preview } from 'vite';

const out = process.argv[2] ?? new URL('../../shots', import.meta.url).pathname;
mkdirSync(out, { recursive: true });
const server = await preview({ configFile: new URL('../vite.mock.config.ts', import.meta.url).pathname, preview: { port: 5198, strictPort: true }, logLevel: 'error' });
const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : { channel: 'chrome' });

const click = (name) => (page) => page.getByRole('button', { name, exact: true }).first().click();
const SCREENS = [
  { name: 'page-empty', q: 'scene=empty', wait: 'No recalls yet' },
  { name: 'page-sample-confirm', q: 'scene=empty', wait: 'No recalls yet', act: [click('Load a sample project story')], then: 'Create 14 tickets' },
  { name: 'page-list', q: 'scene=answered', wait: 'left to answer' },
  { name: 'start-search', q: 'scene=sample&path=/start', wait: 'Recently updated' },
  {
    name: 'preview',
    q: 'scene=sample',
    wait: 'Recall the sample decision',
    act: [(p) => p.getByRole('button', { name: /Recall the sample/ }).click(), click('Trace what is built on it')],
    then: 'Start the recall',
  },
  { name: 'recall', q: 'scene=answered&path=/recall/open', wait: 'Jira shows' },
  { name: 'recall-answering', q: 'scene=answered&path=/recall/open', wait: 'Jira shows', act: [(p) => p.getByRole('button', { name: /^Not affected/ }).first().click()], then: 'Why is this ticket' },
  { name: 'recall-limited', q: 'scene=limited&path=/recall/open', wait: 'Jira shows' },
  { name: 'recall-closed', q: 'scene=closed&path=/recall/open', wait: 'Jira shows' },
  { name: 'page-error', q: 'scene=error', wait: 'limiting requests' },
  { name: 'page-loading', q: 'scene=slow', wait: 'Loading recalls' },
  { name: 'panel-held', q: 'scene=recall&surface=panel&issue=session', wait: 'Not affected', w: 300 },
  { name: 'panel-escaped', q: 'scene=recall&surface=panel&issue=api', wait: 'Not affected', w: 300 },
  { name: 'panel-answering', q: 'scene=recall&surface=panel&issue=session', wait: 'Not affected', act: [(p) => p.getByRole('button', { name: /^Reworked/ }).click()], then: 'What changed', w: 300 },
  { name: 'panel-suspect', q: 'scene=recall&surface=panel&issue=help', wait: 'Not related', w: 300 },
  { name: 'panel-cleared', q: 'scene=answered&surface=panel&issue=tabs', wait: 'Why it is not affected', w: 300 },
  { name: 'panel-clean', q: 'scene=recall&surface=panel&issue=search', wait: 'No open recall touches this ticket', w: 300 },
  { name: 'panel-decision', q: 'scene=recall&surface=panel&issue=decision', wait: 'has been recalled', w: 300 },
  { name: 'page-list-narrow', q: 'scene=answered', wait: 'left to answer', w: 400 },
  { name: 'recall-narrow', q: 'scene=answered&path=/recall/open', wait: 'Jira shows', w: 400 },
];

const problems = [];
const jobs = SCREENS.flatMap((s) => ['light', 'dark'].map((theme) => ({ ...s, theme })));
const work = async () => {
  for (let job = jobs.shift(); job; job = jobs.shift()) {
    const { name, q, wait, act = [], then, theme, w = 1040 } = job;
    const page = await browser.newPage({ viewport: { width: w, height: w < 500 ? 640 : 800 }, deviceScaleFactor: 2, colorScheme: theme });
    const id = `${name}-${theme}`;
    page.on('pageerror', (e) => problems.push(`${id}: ${e.message}`));
    page.on('console', (m) => m.type() === 'error' && problems.push(`${id}: ${m.text()}`));
    try {
      await page.goto(`http://localhost:5198/?${q}&theme=${theme}`);
      await page.getByText(wait).first().waitFor({ timeout: 8000 });
      for (const step of act) await step(page);
      if (then) await page.getByText(then).first().waitFor({ timeout: 8000 });
      await page.evaluate(() => document.fonts.ready);
      const extra = await page.evaluate(() => document.getElementById('root').scrollWidth - document.getElementById('root').clientWidth);
      if (extra > 0) problems.push(`${id}: scrolls sideways by ${extra}px`);
      const painted = () => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
      await painted();
      // The app scrolls inside the window, so make the window as high as the content.
      await page.setViewportSize({ width: w, height: Math.max(200, await page.evaluate(() => document.body.scrollHeight)) });
      await painted();
      await page.screenshot({ path: `${out}/${id}.png` });
    } catch (e) {
      problems.push(`${id}: ${e.message.split('\n')[0]}`);
    }
    await page.close();
  }
};
await Promise.all([work(), work(), work(), work()]);
await browser.close();
await server.close();
console.log(problems.length ? problems.join('\n') : `${SCREENS.length * 2} screenshots in ${out}, no page errors, no sideways scrolling`);
process.exit(problems.length ? 1 : 0);
