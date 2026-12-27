// Screenshots of the seasons in and out of their windows (for reviews), from the built dist/.
//   npm run build && node scripts/shots-seasons.mjs <outDir>
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { startPreview, launchBrowser, newPage } from './ui-harness.mjs';

const outDir = process.argv[2] ?? 'shots-seasons';
mkdirSync(outDir, { recursive: true });
const server = await startPreview('dist');
const browser = await launchBrowser();

async function ready(page, url) {
  await page.goto(url);
  await page.waitForFunction(() => document.querySelectorAll('select.side option').length > 0 && document.querySelector('select.animal option') !== null);
  await page.evaluate(() => (document.querySelector('details.settings').open = true));
  await page.waitForTimeout(600);
}

const cases = [
  { name: '1-masopust-in-season-test-date', date: '2026-10-15', query: '?datum=2027-02-05', viewport: 'desktop' },
  { name: '2-masopust-mobile', date: '2026-10-15', query: '?datum=2027-02-05', viewport: 'mobile' },
  { name: '3-out-of-season-2027-04-10', date: '2027-04-10', query: '', viewport: 'desktop' },
  { name: '4-christmas-in-season-2026-12-15', date: '2026-12-15', query: '', viewport: 'desktop' },
  { name: '5-masopust-real-date-2027-02-05', date: '2027-02-05', query: '', viewport: 'desktop' },
  { name: '10-velikonoce-mobile', date: '2026-10-15', query: '?datum=2027-03-15', viewport: 'mobile' },
];
for (const c of cases) {
  const { page, context, errors } = await newPage(browser, c.viewport, { date: c.date, local: { 'skm.color': 'w' } });
  await ready(page, `${server.url}${c.query}`);
  await page.screenshot({ path: join(outDir, `${c.name}.png`), fullPage: c.viewport === 'mobile' });
  if (errors.length) console.error(`${c.name}: ${errors.join(' | ')}`);
  await context.close();
}

// Every Masopust character on the violet board, as white (player) and black (opponent).
{
  const ids = ['koblizci', 'medvedi', 'kominici', 'kobyly', 'sasci'];
  for (let i = 0; i < ids.length; i++) {
    const me = ids[i];
    const them = ids[(i + 1) % ids.length];
    const { page, context } = await newPage(browser, 'desktop', { date: '2027-02-05', local: { 'skm.color': 'w', 'skm.animal.season.masopust': me, 'skm.opponent.season.masopust': them } });
    await ready(page, server.url);
    const box = await page.locator('cg-board').boundingBox();
    await page.screenshot({ path: join(outDir, `9-board-${me}-vs-${them}.png`), clip: { x: box.x - 6, y: box.y - 6, width: box.width + 12, height: box.height + 12 } });
    await context.close();
  }
}

// The owl's Masopust greeting during the piece drop, and the win confetti.
{
  const { page, context } = await newPage(browser, 'desktop', { date: '2026-10-15', local: { 'skm.color': 'w' } });
  await ready(page, `${server.url}?datum=2027-02-05`);
  await page.click('.board-start');
  await page.waitForSelector('.announce:not([hidden])', { timeout: 5000 }).catch(() => {});
  await page.waitForTimeout(150); // the announcement shows for about a second during the piece drop
  await page.screenshot({ path: join(outDir, '6-masopust-greeting.png') });
  await page.evaluate(() => {
    // Same markup as throwConfetti() in main.ts, frozen mid-fall for the picture.
    const layer = document.createElement('div');
    layer.className = 'confetti';
    for (let i = 0; i < 30; i++) {
      const bit = document.createElement('i');
      bit.style.left = `${(i * 37) % 100}%`;
      bit.style.top = `${(i * 53) % 90}%`;
      bit.style.background = ['#e94f37', '#f6c445', '#4f9de9', '#7bc96f', '#b46fd6', '#ff8fb1'][i % 6];
      bit.style.animation = 'none';
      bit.style.transform = `rotate(${i * 47}deg)`;
      layer.appendChild(bit);
    }
    document.body.appendChild(layer);
  });
  await page.screenshot({ path: join(outDir, '7-masopust-confetti.png') });
  await context.close();
}

// Move dots on the violet board: the knight on g1 selected (white below).
{
  const { page, context } = await newPage(browser, 'desktop', { date: '2026-10-15', local: { 'skm.color': 'w' } });
  await ready(page, `${server.url}?datum=2027-02-05`);
  await page.click('.board-start');
  await page.waitForSelector('.announce', { state: 'hidden', timeout: 8000 }).catch(() => {});
  await page.waitForTimeout(800);
  const box = await page.locator('cg-board').boundingBox();
  const sq = box.width / 8;
  await page.mouse.click(box.x + sq * 6.5, box.y + sq * 7.5); // g1
  await page.waitForTimeout(200);
  await page.screenshot({ path: join(outDir, '8-masopust-move-dots.png'), clip: { x: box.x - 10, y: box.y - 10, width: box.width + 20, height: box.height + 20 } });
  await context.close();
}

await browser.close();
await server.close?.();
console.log(`screenshots in ${outDir}`);
process.exit(0);
