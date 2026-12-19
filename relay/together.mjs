import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {start} from './local.mjs';

const {origin, url, endpoint, stop} = await start(true);
const errors = [];
const initial = ['BoothTest01', 'BoothTest02', 'BoothTest03', 'BoothTest04'];
const [a1, a2, b1, c1] = initial;
const fair = [a1, b1, c1, a2], voted = [c1, a1, b1, a2];
const titles = ['Summer Static', 'Velvet Radio', 'Night Drive', 'Dance Floor'];
const buttons = '#gUp button[data-vote]';

async function open(browser, address, name) {
  const context = await browser.newContext({serviceWorkers: 'block', isMobile: !!name,
    viewport: name ? {width: 360, height: 800} : {width: 1366, height: 900}});
  await context.route('**/*', route => {
    const target = new URL(route.request().url());
    if (target.origin === origin) return route.continue();
    // Drive the real Booth controls without loading YouTube or playing audio.
    if (target.href === 'https://www.youtube.com/iframe_api') return route.fulfill({
      contentType: 'text/javascript', body: `
        window.YT = {Player: class {
          constructor(id, {events}) { this.events = events; setTimeout(events.onReady, 0); }
          cueVideoById() { this.events.onStateChange({data: 5}); }
          playVideo() { this.events.onStateChange({data: 1}); }
          loadVideoById() { this.playVideo(); }
          getDuration() { return 200; }
          getCurrentTime() { return 20; }
          unMute() {}
          setVolume(v) { this.v = v; }
          getVolume() { return this.v; }
        }};
        window.onYouTubeIframeAPIReady();
      `
    });
    if (target.hostname === 'www.youtube.com' && target.pathname === '/oembed') {
      const id = new URL(target.searchParams.get('url')).searchParams.get('v');
      return route.fulfill({json: {title: titles[initial.indexOf(id)], author_name: 'Booth Sessions'},
        headers: {'access-control-allow-origin': '*'}});
    }
    return route.abort();
  });
  await context.routeWebSocket(u => !u.href.startsWith(endpoint + '/'), ws => ws.close());
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(address);
  if (name) {
    await page.locator('#gConn', {hasText: 'You can have'}).waitFor();
    await page.fill('#gName', name);
  }
  return page;
}

async function order(page, ids, host = false) {
  const selector = (host ? '#qlist' : '#gUp') + ' li.row img.th';
  await page.waitForFunction(([s, expected]) => {
    const actual = Array.from(document.querySelectorAll(s), el => new URL(el.src).pathname.split('/').at(-2));
    return actual.join() === expected.join();
  }, [selector, ids]);
}

async function run(browser) {
  const host = await open(browser, url);
  await host.click('#inviteBtn');
  await host.click('#invOpen');
  await host.locator('#invState', {hasText: 'Open.'}).waitFor();
  const together = host.locator('#invTogether');
  assert.equal(await together.isChecked(), false);
  await host.click('label:has(#invTogether)');
  assert.ok(await together.isChecked());
  const link = 'http://' + await host.innerText('#invLink');
  assert.ok(link.startsWith(url + '#p='));
  const preview = host.locator('#invPreview');
  assert.equal(await preview.getAttribute('href'), link);
  const [sample] = await Promise.all([host.waitForEvent('popup'), preview.click()]);
  await sample.locator('#gConn', {hasText: 'You can have'}).waitFor();
  await sample.close();
  const guests = await Promise.all(['Mira', 'Sam', 'Dev'].map(name => open(browser, link, name)));
  const [a, b, c] = guests;
  const sync = ids => Promise.all([order(host, ids, true), ...guests.map(p => order(p, ids))]);
  async function add(page, id, expected) {
    await page.fill('#gq', 'https://youtu.be/' + id);
    await page.press('#gq', 'Enter');
    await sync(expected);
  }
  await add(a, a1, [a1]);
  await new Promise(resolve => setTimeout(resolve, 3100)); // Respect the guest request interval.
  await add(a, a2, [a1, a2]);
  await add(b, b1, [a1, b1, a2]);
  await add(c, c1, fair);
  console.log('Three guests joined without relay setup. Each guest gets a turn before a repeat.');

  for (const [page, mine] of [[a, [0, 3]], [b, [1]], [c, [2]]]) {
    assert.equal(await page.locator(buttons).count(), 4);
    for (let i = 0; i < 4; i++) assert.equal(await page.locator(buttons).nth(i).isDisabled(), mine.includes(i));
  }
  const heart = b.locator(buttons).nth(2);
  const key = await heart.getAttribute('data-vote');
  assert.ok(key);
  const target = buttons + '[data-vote="' + key + '"]';
  const pressed = value => b.locator(target + '[aria-pressed="' + value + '"]').waitFor();
  await heart.click();
  await sync(voted);
  await pressed(true);
  assert.equal(await a.locator(target).getAttribute('aria-pressed'), 'false');
  assert.ok(await c.locator(target).isDisabled());
  for (const page of guests) {
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'Guest view overflows');
  }
  if (process.env.BOOTH_SHOTS) {
    await c.screenshot({path: 'guest.png', fullPage: true});
    await host.click('#invX');
    await host.locator('#invite').waitFor({state:'hidden'});
    await host.screenshot({path: 'host.png', fullPage: true});
  }
  await b.reload();
  await pressed(true);
  await host.reload();
  await host.click('#inviteBtn');
  await host.locator('#invState', {hasText: 'Open.'}).waitFor();
  assert.ok(await together.isChecked());
  await sync(voted);
  await pressed(true);
  console.log('Only other guests can vote. The vote survives guest and host reloads.');

  await host.click('label:has(#invPause)');
  await Promise.all(guests.map(p => p.locator('#gConn', {hasText: 'paused'}).waitFor()));
  for (const page of guests) assert.equal(await page.locator(buttons + ':disabled').count(), 4);
  await host.click('label:has(#invPause)');
  await b.locator(target + ':enabled').waitFor();
  await b.click(target);
  await sync(fair);
  await pressed(false);
  await host.click('#invX');
  await host.click('#mix');
  await a.locator('#spotlight', {hasText:'Your pick is playing'}).waitFor();
  await b.locator('#spotlight', {hasText:'Your pick is next'}).waitFor();
  await sync([b1, c1, a2]);
  await b.locator(buttons).last().click();
  await b.locator(buttons + '[aria-pressed=true]').waitFor();
  await sync([b1, c1, a2]);
  await host.locator('#qlist li.row').last().locator('[data-a=top]').click({force:true});
  await sync([a2, b1, c1]);
  await b.click(target);
  await pressed(true);
  await sync([a2, c1, b1]);
  console.log('Simulated playback confirms the personal spotlight. Votes respect earlier turns and host moves.');
  await host.click('#inviteBtn');
  await host.click('label:has(#invTogether)');
  await Promise.all(guests.map(p => p.locator(buttons).first().waitFor({state: 'hidden'})));
  await host.click('#invClose');
  await host.click('#invClose');
  await Promise.all(guests.map(p => p.locator('#gOver').waitFor()));
  assert.deepEqual(errors, []);
  console.log('Pause locks votes. Undo restores the fair order. The host can turn voting off and close the party.');
}

let browser;
try {
  browser = await chromium.launch({executablePath: process.env.BOOTH_CHROMIUM || undefined,
    args: ['--disable-dev-shm-usage', '--disable-background-networking']});
  await run(browser);
} finally {
  await browser?.close();
  await stop();
}
