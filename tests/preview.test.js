import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { once } from 'node:events';
import test from 'node:test';
import { chromium } from 'playwright-core';

const taskApp = `<!doctype html><html><body>
  <form><input aria-label="任务"><button>添加</button></form><output></output>
  <script>
    const output = document.querySelector('output');
    output.textContent = localStorage.getItem('task') || '';
    document.querySelector('form').addEventListener('submit', event => {
      event.preventDefault();
      output.textContent = document.querySelector('input').value;
      localStorage.setItem('task', output.textContent);
    });
  </script></body></html>`;

test('generated forms submit, survive a reload and keep published visitor data separate', async t => {
  const module = await readFile(new URL('../public/preview.js', import.meta.url));
  const server = createServer((req, res) => {
    if (req.url === '/preview.js') {
      res.writeHead(200, { 'Content-Type': 'text/javascript' }).end(module);
    } else {
      res.writeHead(200, { 'Content-Type': 'text/html' }).end('<main></main>');
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH });
  t.after(() => browser.close());
  const page = await browser.newPage();
  const address = 'http://127.0.0.1:' + server.address().port;
  async function openPreview(scope) {
    await page.goto(address);
    await page.evaluate(async ({ html, scope }) => {
      const { mountPreview } = await import('/preview.js');
      mountPreview(document.querySelector('main'), { html, projectId: 'test-project', scope });
    }, { html: taskApp, scope });
    return page.frameLocator('iframe');
  }

  let frame = await openPreview('workspace');
  await frame.getByRole('textbox').fill('提交笔试');
  await frame.getByRole('button', { name: '添加' }).click();
  await frame.getByText('提交笔试', { exact: true }).waitFor();
  await page.waitForFunction(() => Object.entries(localStorage).some(([, value]) => value.includes('提交笔试')));
  frame = await openPreview('workspace');
  assert.equal(await frame.locator('output').textContent(), '提交笔试');
  frame = await openPreview('published');
  assert.equal(await frame.locator('output').textContent(), '');
});
