// Shared helpers for the page specs (Playwright, both the `file` and `http` projects).
import { expect } from '@playwright/test';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import fs from 'node:fs';
import vm from 'node:vm';

export const PORT = process.env.TS_PORT || 8805;
export const expected = JSON.parse(fs.readFileSync('test/expected_counts.json', 'utf8'));

export function sample(name) {
  return fs.readFileSync(path.join('data/samples', name), 'utf8');
}

export function pageUrl(info, file = 'index.html') {
  if (info.project.name === 'file') return pathToFileURL(path.resolve(file)).href;
  return `http://127.0.0.1:${PORT}/${file}`;
}

export function isLocal(url) {
  return url.startsWith('file:') || url.startsWith('blob:') || url.startsWith('data:') ||
    url.startsWith(`http://127.0.0.1:${PORT}/`) || url === 'about:blank';
}

// Every outside host is blocked unless a test mocks it; the list records what was tried.
export async function blockNetwork(page) {
  const outside = [];
  await page.context().route(url => !isLocal(url.href), route => {
    outside.push(route.request().url());
    return route.abort();
  });
  return outside;
}

// "Not calibrated yet" state: over HTTP the request for data/calibration.js fails, and in both projects
// TS.calibration is pinned to null before any page script runs (file:// requests can't be routed).
export async function withoutCalibration(page) {
  await page.route('**/data/calibration.js', route => route.fulfill({ status: 404, body: '' }));
  await page.addInitScript(() => {
    const TS = self.TS = self.TS || {};
    Object.defineProperty(TS, 'calibration', { get: () => null, set: () => {}, configurable: false });
  });
}

export async function openPage(page, info, options = {}) {
  if (options.calibration === false) await withoutCalibration(page);
  if (options.theme) {
    await page.emulateMedia({ colorScheme: options.theme });
  }
  const outside = options.network ? [] : await blockNetwork(page);
  await page.goto(pageUrl(info));
  await expect(page.locator('body')).toHaveAttribute('data-ready', 'true');
  return outside;
}

export async function selectModel(page, id) {
  await page.locator('#model-search').fill(id);
  await page.locator('#model-search').press('Enter');
  await expect(page.locator('#result-id')).toContainText(id);
}

export async function typeText(page, text) {
  await page.locator('#input-text').fill(text);
}

// Wait until the results card shows a finished count and return its number.
export async function resultCount(page) {
  await expect(page.locator('#result-count .big')).not.toHaveText('0');
  await expect(page.locator('#result-detail')).not.toHaveText(/Counting|Loading/);
  const text = await page.locator('#result-count .big').textContent();
  return Number(text.replace(/[~,]/g, ''));
}

export function catalog() {
  const context = { };
  context.self = context;
  vm.createContext(context);
  vm.runInContext(fs.readFileSync('data/catalog.js', 'utf8'), context);
  return context.TS.catalog;
}

// Drop Files on the tool area through a real DataTransfer.
export async function dropFiles(page, files) {
  const handle = await page.evaluateHandle(list => {
    const transfer = new DataTransfer();
    for (const item of list) {
      const bytes = Uint8Array.from(atob(item.base64), char => char.charCodeAt(0));
      transfer.items.add(new File([bytes], item.name, { type: item.type || '' }));
    }
    return transfer;
  }, files.map(file => ({ name: file.name, type: file.type,
    base64: Buffer.from(file.content).toString('base64') })));
  await page.locator('#tool').dispatchEvent('drop', { dataTransfer: handle });
}

// A one-page PDF; with `text` null the page has no text layer.
export function makePdf(text) {
  const stream = text == null ? '' : `BT /F1 18 Tf 20 100 Td (${text}) Tj ET`;
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 200] /Contents 4 0 R ' +
      '/Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'
  ];
  let body = '%PDF-1.4\n';
  const offsets = [];
  objects.forEach((object, index) => {
    offsets.push(body.length);
    body += `${index + 1} 0 obj\n${object}\nendobj\n`;
  });
  const xref = body.length;
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) body += String(offset).padStart(10, '0') + ' 00000 n \n';
  body += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return body;
}

export function calibrationData() {
  const context = {};
  context.self = context;
  vm.createContext(context);
  vm.runInContext(fs.readFileSync('data/calibration.js', 'utf8'), context);
  return context.TS.calibration;
}
