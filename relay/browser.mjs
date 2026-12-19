import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {start} from './local.mjs';

const {origin, url, endpoint, stop} = await start(true);
const errors = [];
const frames = [];
const songs = Array.from({length: 20}, (_, i) => 'BoothTest' + String(i).padStart(2, '0'));
const waiting = /Up next|Waiting, \d+ songs? ahead/;

async function open(context, address) {
  const page = await context.newPage();
  page.setDefaultTimeout(20000);
  page.on('pageerror', e => errors.push(e.message));
  page.on('websocket', ws => ws.on('framesent', e => frames.push(e.payload)));
  await page.goto(address);
  return page;
}

async function submit(page, song) {
  await page.fill('#gq', 'https://youtu.be/' + song);
  await page.press('#gq', 'Enter');
  await page.waitForFunction(() => !document.querySelector('#gq').value);
}

async function checkQueue(host, expected) {
  const selector = '#qlist li.row img.th';
  await host.waitForFunction(([s, n]) => document.querySelectorAll(s).length === n, [selector, expected.length]);
  const ids = await host.locator(selector).evaluateAll(nodes => nodes.map(img => new URL(img.src).pathname.split('/').at(-2)));
  assert.deepEqual(ids.sort(), [...expected].sort());
}

async function run(browser) {
  async function context(mobile) {
    const session = await browser.newContext({serviceWorkers: 'block', isMobile: mobile,
      viewport: mobile ? {width: 390, height: 844} : {width: 1366, height: 900}});
    await session.route('**/*', route => {
      if (new URL(route.request().url()).origin === origin) return route.continue();
      return route.abort();
    });
    await session.routeWebSocket(u => !u.href.startsWith(endpoint + '/'), ws => ws.close());
    return session;
  }
  const laptop = await context(false);
  let host = await open(laptop, url);
  await host.click('#menuBtn');
  await host.fill('#relay', endpoint);
  await host.click('#relayf button');
  await host.click('#sheetX');
  await host.click('#inviteBtn');
  await host.click('#invOpen');
  await host.locator('#invState', {hasText: 'Open.'}).waitFor();
  await host.locator('#invPreview').waitFor();
  const link = 'http://' + await host.innerText('#invLink');
  assert.ok(link.startsWith(url + '#p='));
  const phones = [], guests = [];
  async function join(phone) {
    const page = await open(phone, link);
    await page.locator('#gConn', {hasText: 'You can have'}).waitFor();
    return page;
  }
  for (let batch = 0; batch < 5; batch++) {
    const next = await Promise.all(Array.from({length: 4}, () => context(true)));
    phones.push(...next);
    guests.push(...await Promise.all(next.map(join)));
  }
  console.log('20 independent guests joined through the host invite');
  const confirm = page => page.locator('#gMine', {hasText: waiting}).waitFor();
  await Promise.all(guests.slice(0, 15).map((p, i) => submit(p, songs[i])));
  await checkQueue(host, songs.slice(0, 15));
  await Promise.all(guests.slice(0, 15).map(confirm));
  await guests[0].close();
  await host.close();
  await Promise.all(guests.slice(15).map((p, i) => submit(p, songs[i + 15])));
  await Promise.all(guests.slice(15).map(p => p.locator('#gMine', {hasText: 'Waiting for host'}).waitFor()));
  host = await open(laptop, url);
  await host.click('#inviteBtn');
  await host.locator('#invState', {hasText: 'Open.'}).waitFor();
  assert.equal('http://' + await host.innerText('#invLink'), link);
  await checkQueue(host, songs);
  guests[0] = await join(phones[0]);
  await Promise.all(guests.map(confirm));
  console.log('Host and guest restored, five held requests delivered, all 20 positions confirmed');

  // Choose a song outside the first eight to exercise host-side duplicate checks.
  const last = await host.locator('#qlist li.row img.th').last().getAttribute('src');
  await submit(guests[0], new URL(last).pathname.split('/').at(-2));
  await guests[0].locator('#gMine', {hasText: 'already waiting or playing'}).waitFor();
  await checkQueue(host, songs);
  await guests[1].click('#gMine button[data-r]');
  await guests[1].locator('#gMineCard').waitFor({state: 'hidden'});
  await checkQueue(host, songs.filter(id => id !== songs[1]));
  await host.click('label:has(#invTogether)');
  const choice = '#gUp button[data-vote]:enabled';
  await guests[0].locator(choice).first().waitFor();
  const key = await guests[0].locator(choice).first().getAttribute('data-vote');
  const target = '#gUp button[data-vote="' + key + '"]';
  await Promise.all(guests.map(p => p.locator(target).waitFor()));
  const voters = (await Promise.all(guests.map(async p => await p.locator(target).isEnabled() ? p : null))).filter(Boolean);
  assert.equal(voters.length, 19);
  await Promise.all(voters.map(p => p.click(target)));
  await Promise.all(guests.map(p => p.locator(target, {hasText: '19'}).waitFor()));
  await checkQueue(host, songs.filter(id => id !== songs[1]));
  console.log('All 20 guests see the same 19 simultaneous hearts on one song');
  await host.click('#invClose');
  await host.click('#invClose');
  await Promise.all(guests.map(p => p.locator('#gOver').waitFor()));
  assert.deepEqual(errors, []);
  assert.ok(frames.length > 20 && !frames.some(m => m.includes('BoothTest')));
  console.log('Duplicate rejected, withdrawal confirmed, room closed for all guests, no plaintext song IDs or page errors');
}

let browser;
try {
  browser = await chromium.launch({executablePath: process.env.BOOTH_CHROMIUM || undefined,
    args: ['--disable-dev-shm-usage', '--disable-background-networking', '--renderer-process-limit=10']});
  await run(browser);
} finally {
  await browser?.close();
  await stop();
}
