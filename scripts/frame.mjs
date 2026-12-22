// Puts the app in an iframe the way Jira does and proves, with a real mouse wheel, that the last
// element of every screen can be reached and that its main action shows without scrolling.
//   fixed    the frame stays 700px high and may not scroll; the parent page cannot scroll either
//   clipped  the host grows the frame to fit, but shows only 700px of it and cannot scroll
//   grown    the host grows the frame to fit and scrolls it itself
import { createServer } from 'node:http';
import { chromium } from 'playwright-core';
import { preview } from 'vite';

const PORT = 5196;
const HEIGHT = Number(process.env.FRAME_HEIGHT ?? 700);
const js = (name) => new URL(`../node_modules/iframe-resizer/js/${name}`, import.meta.url).pathname;
const server = await preview({ configFile: new URL('../vite.mock.config.ts', import.meta.url).pathname, preview: { port: PORT, strictPort: true }, logLevel: 'error' });
const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : { channel: 'chrome' });

const click = (name) => (f) => f.getByRole('button', { name }).first().click();
const SCREENS = [
  { name: 'empty list', q: 'scene=empty', wait: 'No recalls yet', main: 'Start a recall' },
  { name: 'sample', q: 'scene=empty', wait: 'No recalls yet', act: [click('Load a sample project story')], then: 'Create 14 tickets', main: /^Create 14 tickets/ },
  { name: 'sample, list open', q: 'scene=empty', wait: 'No recalls yet', act: [click('Load a sample project story'), (f) => f.getByText('Show the 14 tickets').click({ timeout: 2000 })], then: 'Create 14 tickets', main: /^Create 14 tickets/ },
  { name: 'list', q: 'scene=answered', wait: 'left to answer', main: 'Start a recall' },
  { name: 'search', q: 'scene=sample&path=/start', wait: 'Recently updated', main: 'Cancel' },
  { name: 'form', q: 'scene=sample', wait: 'Recall the sample decision', act: [click(/Recall the sample/)], then: 'What was wrong', main: 'Trace what is built on it' },
  { name: 'preview', q: 'scene=sample', wait: 'Recall the sample decision', act: [click(/Recall the sample/), click('Trace what is built on it')], then: 'Check the trace', main: 'Start the recall' },
  { name: 'recall', q: 'scene=answered&path=/recall/open', wait: 'Jira shows', main: 'Close recall' },
  { name: 'recall, history open', q: 'scene=answered&path=/recall/open', wait: 'Jira shows', act: [(f) => f.getByText('History (').click()], main: 'Rescan', scrolled: true },
  { name: 'closed recall', q: 'scene=closed&path=/recall/open', wait: 'Jira shows', main: 'Back to all recalls' },
  { name: 'panel', q: 'scene=recall&surface=panel&issue=session', wait: 'Not affected', main: /^Not affected/, w: 300 },
  { name: 'panel form', q: 'scene=recall&surface=panel&issue=search', wait: 'No open recall', act: [click('Start a recall from this ticket')], then: 'What was wrong', main: 'Trace what is built on it', w: 300 },
];

const host = (mode, url, w) => `<!doctype html><style>html,body{margin:0;height:100%;overflow:hidden}
#view{height:${HEIGHT}px;overflow:${mode === 'grown' ? 'auto' : 'hidden'}}iframe{display:block;border:0;width:${w}px;height:${mode === 'fixed' ? HEIGHT : 150}px}</style>
<h1 style="margin:0;height:60px">Red Tag</h1><div id="view"><iframe id="app" scrolling="no" src="${url}"></iframe></div>`;

// Another origin than the app, as in Jira.
const outer = createServer((req, res) => {
  const p = new URL(req.url, 'http://127.0.0.1').searchParams;
  res.setHeader('Content-Type', 'text/html');
  res.end(host(p.get('mode'), `http://localhost:${PORT}/?${(p.get('q') ?? '').replaceAll('"', '')}`, Number(p.get('w'))));
}).listen(PORT - 1, '127.0.0.1');

const problems = [];
const jobs = ['fixed', 'clipped', 'grown'].flatMap((mode) => SCREENS.map((s) => ({ ...s, mode })));
const total = jobs.length;
const work = async () => {
  for (let job = jobs.shift(); job; job = jobs.shift()) {
    const { name, mode, q, wait, act = [], then, main, scrolled, w = 1000 } = job;
    const page = await browser.newPage({ viewport: { width: 1040, height: 60 + HEIGHT } });
    page.setDefaultTimeout(4000);
    const fail = (what) => problems.push(`${mode}, ${name}: ${what}`);
    try {
      await page.goto(`http://127.0.0.1:${PORT - 1}/?${new URLSearchParams({ mode, w, q })}`);
      const app = page.frameLocator('#app');
      await app.getByText(wait).first().waitFor();
      if (mode !== 'fixed') {
        await page.frames()[1].addScriptTag({ path: js('iframeResizer.contentWindow.js') });
        await page.addScriptTag({ path: js('iframeResizer.js') });
        await page.evaluate(() => void window.iFrameResize({ checkOrigin: false }, '#app'));
      }
      for (const step of act) await step(app);
      if (then) await app.getByText(then).first().waitFor();
      await page.waitForTimeout(300);

      // Playwright reports positions in the outer page, so these are what a person sees.
      const inView = async (target) => {
        const box = await target.boundingBox();
        return box !== null && box.height > 0 && box.y >= 59 && box.y + box.height <= 61 + HEIGHT;
      };
      if (!scrolled && !(await inView(app.getByRole('button', { name: main }).first()))) fail('main action needs scrolling');

      const content = page.frames()[1];
      const last = await content.evaluateHandle(() => {
        const seen = [...document.querySelectorAll('#root *')].filter((e) => {
          const r = e.getBoundingClientRect();
          return e.checkVisibility() && r.width > 2 && r.height > 2 && !e.closest('.sr') && !e.closest('svg');
        });
        const bottom = (e) => e.getBoundingClientRect().bottom;
        return seen.filter((e) => ![...e.children].some((c) => seen.includes(c))).reduce((a, b) => (bottom(b) >= bottom(a) ? b : a));
      });
      await page.mouse.move(w / 2, 60 + HEIGHT / 2);
      for (let i = 0; i < 30 && !(await inView(last)); i += 1) {
        await page.mouse.wheel(0, 400);
        await page.waitForTimeout(80);
      }
      if (!(await inView(last))) fail(`the last element cannot be reached: ${await last.evaluate((e) => e.outerHTML.slice(0, 80))} at ${JSON.stringify(await last.boundingBox())}`);

      if (mode === 'grown') {
        const [frame, natural] = [(await page.locator('#app').boundingBox()).height, await content.evaluate(() => document.querySelector('#root').scrollHeight)];
        if (Math.abs(frame - natural) > 2) fail(`the frame is ${frame}px high for ${natural}px of content`);
      }
    } catch (e) {
      fail(e.message.split('\n')[0]);
    }
    await page.close();
  }
};
await Promise.all([work(), work(), work(), work(), work(), work()]);
await browser.close();
await server.close();
outer.close();
console.log(problems.length ? problems.sort().join('\n') : `ok  ${total} cases: every last element can be reached, every main action shows at once`);
process.exit(problems.length ? 1 : 0);
