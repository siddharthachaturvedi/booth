// Default to the local relay. BOOTH_DIRECT=1 selects WebRTC with local signaling.
// Substitute only external services. No requests leave the test browser.
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {createServer} = require('node:http');
const {execFileSync} = require('node:child_process');
const {join} = require('node:path');
const {chromium} = require('playwright');
const jsQR = require('jsqr');
const {PNG} = require('pngjs');

const titles = ['Sunlit Pier', 'Glass Pebbles', 'City Kites', 'Quiet Orbit'];
const tracks = titles.map((title, i) => ({id:'BoothTest0' + i, title, artist:'Test fixtures', secs:8}));
const ids = tracks.map(x => x.id);
const profiles = ids.map((id,i) => [id, {b:[120,91,121,80][i], at:Date.now()}]);
const video = execFileSync('ffmpeg', ['-loglevel','error','-f','lavfi','-i','color=c=teal:s=480x270:r=10:d=8',
  '-an','-c:v','libvpx','-threads','1','-f','webm','pipe:1']);
const files = new Map(['index.html','booth.html'].map(name => ['/' + name, readFileSync(join(__dirname,'..',name))]));
async function checkSpotify(page) {
  const id = 'BoothSpotifyFixture000', track = 'https://open.spotify.com/intl-de/track/' + id + '?si=private';
  const url = 'https://open.spotify.com/oembed**', search = 'https://booth-search.prodteq.workers.dev/**';
  const headers = {'Access-Control-Allow-Origin':'*'};
  const fixtures = ['Glass House (Live)', 'Glass House (Remix)', 'Glass House', 'Glass House (Acoustic)', 'Glass House', 'Glass House (Live)'];
  const artist = ['Other Act', 'Test Act', 'Other Act', 'Test Act', 'Test Act', 'Test Act'];
  const songs = fixtures.map((title,i) => ({id:'SpFixture0'+i,title,artist:artist[i]+' - Topic',secs:180}));
  const before = await page.locator('#gMine li').count();
  let title = 'Glass House', author = 'Test Act';
  const meta = route => route.fulfill({headers,json:{title,author_name:author}});
  let denial = '';
  const results = route => route.fulfill({headers,json:denial ? {why:denial} : {songs}});
  await page.route(url,meta);
  await page.route(search,results);
  const field = page.locator('#gq'), choices = page.locator('#gResults .spChoice');
  const paste = async () => {
    await field.fill(track);
    await field.press('Enter');
  };
  try {
    await page.locator('#gSpotify').waitFor();
    await paste();
    await choices.first().waitFor();
    assert.equal(await choices.count(),2);
    assert.match(await choices.first().innerText(),/Test Act/);
    assert.doesNotMatch(await choices.first().innerText(),/Live|Acoustic|Remix/);
    await page.click('[data-gclose]');
    title = 'Glass House - Live';
    await paste();
    await choices.first().waitFor();
    assert.equal(await choices.count(),2);
    assert.match(await choices.first().innerText(),/Live/);
    assert.match(await choices.first().innerText(),/Test Act/);
    await page.click('[data-gclose]');
    title = 'Glass House (Acoustic)'; author = '';
    await paste();
    await choices.first().waitFor();
    assert.equal(await choices.count(),1);
    assert.match(await choices.first().innerText(),/Acoustic/);
    await page.click('[data-gclose]');
    title = 'Glass House (Instrumental)';
    await paste();
    await page.locator('#gFindRow:visible').waitFor();
    assert.equal(await choices.count(),0);
    assert.equal(await field.inputValue(),title);
    assert.equal(await page.locator('#gMine li').count(),before);
    await field.fill('https://spotify.link/Trial-id?si=private');
    await field.press('Enter');
    await page.locator('#gFind',{hasText:'Open in Spotify'}).waitFor();
    assert.equal(await page.getAttribute('#gFind','href'),'https://spotify.link/Trial-id');
    title = 'Glass House'; author = 'Test Act'; denial = 'day';
    await paste();
    await page.locator('#gMsg',{hasText:'used up'}).waitFor();
    assert.equal(await field.inputValue(),'Test Act Glass House');
    denial = 'down';
    await page.click('#spRetry');
    await page.locator('#gMsg',{hasText:'unavailable'}).waitFor();
    denial = '';
    await page.click('#spRetry');
    await choices.first().waitFor();
    assert.equal(await choices.count(),2);
    await page.click('[data-gclose]');
    assert.equal(await page.locator('#gMine li').count(),before);
    console.log('Artist and version ranking, short-link recovery, quota, outage and retry passed without sending a request.');
  } finally {
    await page.unroute(url,meta);
    await page.unroute(search,results);
    await field.fill('');
    await field.blur();
  }
}
const direct = process.env.BOOTH_DIRECT === '1';
const topics = new Map();
let serial = 0;
const server = createServer((req,res) => {
  const url = new URL(req.url,'http://localhost');
  if (url.pathname.startsWith('/relay/')) {
    const key = url.pathname.split('/')[2];
    if (!topics.has(key)) topics.set(key,{clients:new Set(),log:[]});
    const topic = topics.get(key);
    if (req.method === 'POST') {
      let message = '';
      req.on('data', chunk => message += chunk);
      req.on('end', () => {
        const msg = {event:'message',id:'m'+ ++serial,time:Math.floor(Date.now()/1000),message};
        topic.log.push(msg);
        for (const client of topic.clients) {
          const event = 'data: '+JSON.stringify(msg)+'\n\n';
          client.write(event + event); // Simulate repeat delivery with the same receipt.
        }
        res.end('{}');
      });
    } else {
      res.writeHead(200,{'Content-Type':'text/event-stream','Cache-Control':'no-cache'});
      res.write(': connected\n\n');
      const since = url.searchParams.get('since');
      for (const msg of topic.log.slice(topic.log.findIndex(m=>m.id===since)+1))
        res.write('data: '+JSON.stringify(msg)+'\n\n');
      topic.clients.add(res);
      res.on('close', () => topic.clients.delete(res));
    }
    return;
  }
  const path = req.url === '/' ? '/index.html' : req.url;
  if (!files.has(path)) return res.writeHead(404).end();
  res.writeHead(200, {'Content-Type':'text/html; charset=utf-8'}).end(files.get(path));
});
const errors = [], clients = new Map();
function playerFixture() {
  window.calls = [];
  window.YT = {Player:class {
    constructor(id, {events,playerVars}) {
      const frame = this.frame = document.createElement('iframe');
      frame.id = id;
      frame.onload = () => {
        const v = this.video = frame.contentDocument.querySelector('video');
        for (const [name,data] of [['playing',1],['pause',2],['ended',0]]) v.addEventListener(name, () => events.onStateChange({data}));
        events.onReady();
      };
      frame.srcdoc = '<body style="margin:0"><video controls style="width:100%;height:100%"></video></body>';
      document.getElementById(id).replaceWith(frame);
      window.calls.push({id,playerVars});
    }
    getIframe() { return this.frame; }
    getDuration() { return 8; }
    getCurrentTime() { return this.video.currentTime; }
    loadVideoById({videoId}) {
      window.calls.push({videoId});
      this.video.src = 'https://fixture.invalid/' + videoId;
      this.playVideo();
    }
    playVideo() { this.video.play().catch(e => console.error(e.message)); }
    pauseVideo() { this.video.pause(); }
  }};
  window.onYouTubeIframeAPIReady();
}
async function checkFairness(open, origin) {
  const p=await open();
  await p.addInitScript(() => {
    if (location.protocol !== 'http:') return;
    const list = Array.from({length:7}, (_,i) => ({id:'FairGuest0'+i,u:'req'+i,g:'guestA',r:'reques0'+i,title:'Fixture '+i,added:10+i}));
    localStorage.setItem('booth.queue',JSON.stringify(list));
  });
  await p.goto(origin+'/');
  await p.waitForFunction(()=>window.__booth?.D.A.ready);
  await p.click('#menuBtn');
  await p.fill('#relay',origin + '/relay');
  await p.click('#relayf button');
  await p.click('#sheetX');
  await p.click('#inviteBtn'); await p.click('#invOpen');
  await p.selectOption('#invLimit','8');
  const link = 'http://' + await p.innerText('#invLink');
  const g = await open(true);
  await g.goto(link);
  await g.locator('#gConn',{hasText:'1 of 8'}).waitFor();
  const send = async i=>{await g.fill('#gq','https://youtu.be/'+ids[i]);await g.press('#gq','Enter');};
  await send(0);
  await p.waitForFunction(()=>window.__booth.S.queue.length===8);
  assert.deepEqual(await p.evaluate(()=>window.__booth.S.queue.slice(0,2).map(t=>t.id)),['FairGuest00',ids[0]]);
  await g.locator('#gConn',{hasText:'queue is full'}).waitFor();
  await send(1);
  await g.locator('#gMsg',{hasText:'queue is full'}).waitFor();
  assert.equal(await p.evaluate(()=>window.__booth.S.queue.length),8);
  await p.selectOption('#invLimit','16');
  await g.locator('#gConn',{hasText:'8 of 16'}).waitFor();
  for (let i=1;i<4;i++) {
    await send(i);
    await p.waitForFunction(n=>window.__booth.S.queue.length===n,8+i);
  }
  await p.click('#invX');
  const moved=p.locator('#qlist li.row').last();
  const selected=await moved.getAttribute('data-u');
  await moved.hover(); await moved.locator('[data-a=up]').click();
  assert.equal(await p.evaluate(()=>window.__booth.S.queue.at(-2).u),selected);
  await g.waitForFunction(()=>window.__booth.guest.up.length===8);
  const arrows=g.locator('#gUp button[data-v]');
  await arrows.first().tap();
  await p.waitForFunction(()=>window.__booth.S.queue.some(t=>t.v?.length));
  const one=await p.evaluate(()=>window.__booth.S.queue.find(t=>t.v?.length).id);
  await g.locator('#gUp button[data-v]:not([data-v="'+one+'"])').last().tap();
  await p.waitForFunction(id=>window.__booth.S.queue.some(t=>t.id!==id && t.v?.length),one);
  assert.deepEqual(await p.evaluate(()=>[window.__booth.S.queue.at(-2).u,window.__booth.S.queue.flatMap(t=>t.v||[]).length]),[selected,1]);
  await p.click('#inviteBtn');
  await p.click('#invClose'); await p.click('#invClose');
  await g.locator('#hostOwn:visible').waitFor();
  const [fresh] = await Promise.all([g.context().waitForEvent('page'), g.click('#hostOwn')]);
  await fresh.waitForFunction(()=>window.__booth?.D.A.ready);
  await fresh.click('#menuBtn'); await fresh.fill('#relay',origin+'/relay');
  await fresh.click('#relayf button'); await fresh.click('#sheetX');
  await fresh.click('#inviteBtn'); await fresh.click('#invOpen');
  await fresh.waitForFunction(()=>localStorage.getItem('booth.guestStarts')==='1');
  assert.equal(await fresh.evaluate(()=>location.hash),'');
  assert.notEqual('http://'+await fresh.innerText('#invLink'),link);
  console.log('The closing link started a different room. Recorded one local start.');
  console.log('New contributor jumped seven-song backlog. Shared cap, four requests, manual up and single movable vote passed.');
}
async function run(browser, origin) {
  async function open(mobile = false) {
    const context = await browser.newContext({isMobile:mobile, hasTouch:mobile, serviceWorkers:'block',
      viewport:mobile ? {width:390,height:844} : {width:1440,height:960}});
    context.setDefaultTimeout(12000);
    context.on('page', p => p.on('pageerror', e => { errors.push(e.message); console.error(e.stack); }));
    await context.addInitScript(({profs,direct}) => {
      if (location.protocol !== 'http:') return;
      localStorage.setItem('booth.profs', JSON.stringify(profs));
      // Local candidates only. Keep the browser's own data channels and certificates.
      if (!direct) delete window.RTCPeerConnection;
      const PC = window.RTCPeerConnection;
      if (PC) window.RTCPeerConnection = class extends PC { constructor() { super({iceServers:[]}); } };
      navigator.mediaDevices.getDisplayMedia = navigator.mediaDevices.getUserMedia = () => {
        window.audioRequested = true; throw Error('Audio capture disabled');
      };
    }, {profs:profiles,direct});
    await context.routeWebSocket(/.*/, socket => {
      const u = new URL(socket.url()), id = u.searchParams.get('id');
      if (u.hostname !== '0.peerjs.com' || !id) return socket.close();
      clients.set(id,socket);
      socket.onClose(() => { if (clients.get(id) === socket) clients.delete(id); });
      socket.onMessage(raw => {
        const m = JSON.parse(raw);
        if (m.dst) clients.get(m.dst)?.send(JSON.stringify({...m,src:id}));
      });
      socket.send('{"type":"OPEN"}');
    });
    await context.route('**/*', route => {
      const u = new URL(route.request().url()), headers = {'Access-Control-Allow-Origin':'*'};
      if (u.origin === origin) return route.continue();
      if (u.href === 'https://www.youtube.com/iframe_api')
        return route.fulfill({contentType:'text/javascript',body:'(' + playerFixture.toString() + ')()'});
      if (u.hostname === 'fixture.invalid') return route.fulfill({contentType:'video/webm',body:video,headers});
      if (u.hostname === 'booth-search.prodteq.workers.dev' && u.searchParams.get('q') === 'Unlisted')
        return route.fulfill({status:403,body:'Origin denied'});
      if (u.hostname === 'booth-search.prodteq.workers.dev')
        return route.fulfill({json:{songs:tracks.filter(x => x.title.toLowerCase().includes((u.searchParams.get('q') || '').toLowerCase()))},headers});
      if (u.pathname === '/oembed') {
        const track = tracks.find(t => u.href.includes(t.id));
        if (track) return route.fulfill({json:{title:track.title,author_name:track.artist},headers});
      }
      return route.abort();
    });
    return context.newPage();
  }
  const host = await open();
  await host.goto(origin + '/');
  await host.waitForURL(origin + '/booth.html');
  if (!direct) {
    await host.click('#menuBtn');
    await host.fill('#relay',origin + '/relay');
    await host.click('#relayf button');
    await host.click('#sheetX');
  }
  const [tv] = await Promise.all([host.waitForEvent('popup'), host.click('#welGo')]);
  await tv.locator('#rmQr svg:visible,#rmPQ svg:visible').first().waitFor();
  const qr = tv.locator('#rmQr svg:visible,#rmPQ svg:visible').first();
  const png = PNG.sync.read(await qr.screenshot());
  const decoded = jsQR(new Uint8ClampedArray(png.data),png.width,png.height);
  assert.ok(decoded?.data.startsWith(origin + '/booth.html#p='), 'Decode the real TV invite');
  const link = decoded.data;
  const join = async (page, name) => {
    const start = Date.now();
    await page.goto(link);
    try { await page.locator('#gConn',{hasText:'guest spots open'}).waitFor(); }
    catch (e) { console.error(await page.innerText('#gConn'),await host.innerText('#invState'),serial); throw e; }
    console.log(name, Date.now()-start, 'ms from guest navigation to connected');
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  };
  const a = await open(true), b = await open(true);
  await join(a, 'First guest');
  await tv.evaluate(() => {
    window.reactions = 0;
    new MutationObserver(list => list.forEach(m => window.reactions += m.addedNodes.length))
      .observe(document.querySelector('#fx'),{childList:true});
  });
  await a.locator('#gMoment',{hasText:'Watch the TV'}).waitFor();
  const tap = Date.now();
  await a.tap('#gPads button:first-child');
  await tv.waitForFunction(() => window.reactions > 0);
  console.log('Reaction visible on TV after', Date.now()-tap, 'ms');
  await join(b,'Second guest');
  await checkSpotify(b);
  assert.equal(await b.locator('#hostOwn').getAttribute('href'),'./booth.html#host');
  async function request(p,i,n) {
    await p.fill('#gq',titles[i]);
    await p.locator('#gResults [data-gsug]',{hasText:titles[i]}).first().click();
    await host.waitForFunction(n => window.__booth.S.queue.length === n,n);
    await p.locator('#gMine',{hasText:titles[i]}).waitFor();
  }
  const order = async () => host.evaluate(() => window.__booth.S.queue.map(t => t.id));
  await b.fill('#gq','Unlisted');
  await b.press('#gq','Enter');
  await b.locator('#gFindRow:visible').waitFor();
  await b.fill('#gq','https://youtu.be/' + ids[0]);
  await b.press('#gq','Enter');
  await host.waitForFunction(() => window.__booth.S.queue.length === 1);
  console.log('Search denial shows the link fallback. Guest added the first pick by link.');
  await b.locator('#gMoment',{hasText:'Your pick is next'}).waitFor();
  await a.route('https://open.spotify.com/oembed**',route=>route.fulfill({json:{title:titles[1],author_name:'Test fixtures'},headers:{'Access-Control-Allow-Origin':'*'}}));
  await a.route('https://booth-search.prodteq.workers.dev/**',route=>route.fulfill({json:{songs:[tracks[1]]},headers:{'Access-Control-Allow-Origin':'*'}}));
  await a.fill('#gq','https://open.spotify.com/track/BoothSpotifyFixture000');
  await a.press('#gq','Enter');
  await host.waitForFunction(()=>window.__booth.S.queue.length===2);
  assert.equal(await a.locator('.spChoice').count(),0);
  await a.unroute('https://booth-search.prodteq.workers.dev/**');
  console.log('One exact Spotify match added without a second search.');

  await request(a,2,3);
  await b.waitForFunction(id => window.__booth.guest.up.some(u=>u.i===id),ids[1]);
  await b.fill('#gq','https://youtu.be/' + ids[1]); await b.press('#gq','Enter');
  await b.locator('#gMsg',{hasText:'already waiting'}).waitFor();
  await b.route('https://open.spotify.com/oembed**',route=>route.fulfill({json:{title:titles[3]},headers:{'Access-Control-Allow-Origin':'*'}}));
  await b.route('https://booth-search.prodteq.workers.dev/**',route=>route.fulfill({json:{songs:[tracks[3]]},headers:{'Access-Control-Allow-Origin':'*'}}));
  await b.fill('#gq','https://open.spotify.com/track/BoothSpotifyFixture000');
  await b.press('#gq','Enter');
  await b.locator('#gResults .spChoice button').waitFor();
  assert.equal((await order()).length,3);
  await b.click('#gResults .spChoice button');
  await host.waitForFunction(()=>window.__booth.S.queue.length===4);
  console.log('Confirmed Spotify choice added once.');
  assert.deepEqual(await order(),ids);
  console.log('Both guests added two songs without host approval');
  const row = host.locator('#qlist li.row').last();
  await row.hover(); await row.locator('[data-a=top]').click();
  assert.deepEqual(await order(),[ids[3],...ids.slice(0,3)]);
  await b.waitForFunction(id => window.__booth.guest.up[0]?.i===id,ids[3]);
  await b.tap('#gUp button[data-v="' + ids[2] + '"]');
  await host.waitForFunction(id => window.__booth.S.queue.find(t=>t.id===id).v?.length === 1,ids[2]);
  assert.deepEqual(await order(),[ids[3],ids[2],ids[0],ids[1]]);
  await b.waitForFunction(id => window.__booth.guest.up.find(t=>t.i===id)?.v === 1,ids[2]);
  const again = Date.now();
  await b.reload();
  await b.locator('#gConn',{hasText:'guest spots open'}).waitFor();
  await b.locator('#gUp [aria-pressed=true]').waitFor();
  console.log('Reconnected with vote after',Date.now()-again,'ms');
  await b.fill('#gq','https://youtu.be/' + ids[0]); await b.press('#gq','Enter');
  await b.locator('#gMsg',{hasText:'already waiting'}).waitFor();
  assert.deepEqual(await order(),[ids[3],ids[2],ids[0],ids[1]]);
  console.log('Host pin held. Vote survived reconnect. Duplicate rejected.');
  assert.equal(await host.innerText('#whyNext'),'Host pinned');
  assert.equal(await b.locator('#gUp button[aria-pressed=true]').count(),1);
  await host.click('#mix');
  await host.waitForFunction(() => window.__booth.D.A.st === 1);
  await b.locator('#gMoment',{hasText:'Your pick is playing'}).waitFor();
  await a.locator('#gMine',{hasText:'min'}).waitFor();
  assert.equal(await host.locator('.vid iframe').count(),1);
  assert.equal(await host.locator('#viewBtn').isVisible(),false);
  const checkVisible = () => host.evaluate(() => {
    const el=document.getElementById('playerA'), r=el.getBoundingClientRect();
    return r.width >= 200 && r.height >= 200 && [0.05,0.5,0.95].every(y =>
      document.elementFromPoint(r.left+r.width/2,r.top+y*r.height)===el);
  });
  assert.ok(await checkVisible(),'Native controls visible');
  await host.click('#stageBtn');
  await host.waitForTimeout(350);
  assert.ok(await checkVisible(),'Stage leaves controls visible');
  await host.click('#stExit');
  await host.waitForFunction(() => window.calls.length === 3, null, {timeout:20000});
  const calls = await host.evaluate(() => window.calls);
  assert.equal(calls[0].playerVars.controls,1);
  assert.deepEqual(calls.slice(1).map(c=>c.videoId),[ids[3],ids[2]]);
  await host.waitForFunction(() => window.__booth.D.A.st === 1);
  await host.click('#nowPP');
  await host.waitForFunction(() => window.__booth.D.A.st === 2);
  assert.equal(await tv.evaluate(() => window.reactions),1);
  console.log('One TV reaction. One player advanced on video end. No missing requests or duplicates.');
  if (await host.locator('[data-tv=cinema]').isEnabled()) {
    await host.click('[data-tv=cinema]');
    await tv.waitForFunction(() => window.__tv && document.body.classList.contains('cine'));
    console.log('Cinema active');
  }
  assert.equal(await host.evaluate(() => !!window.audioRequested),false);
  // Seed equal votes in a separate host profile. Use the same public host entry and Start button.
  for (const pinned of [false,true]) {
    const p = await open();
    await p.addInitScript(({tracks,pinned}) => {
      if (location.protocol !== 'http:') return;
      localStorage.setItem('booth.queue',JSON.stringify(tracks.slice(0,3).map((t,i)=>({...t,u:'fake'+i,v:['same'],pin:i===1 && pinned}))));
    }, {tracks,pinned});
    await p.goto(origin+'/');
    await p.waitForFunction(() => window.__booth?.D.A.ready);
    await p.click('#mix');
    assert.equal(await p.evaluate(() => window.__booth.S.queue[0].id),pinned ? ids[1] : ids[2]);
    assert.match(await p.innerText('#whyNext'),pinned ? /Host pinned/ : /tempo/);
    if (pinned) {
      await p.waitForFunction(() => window.__booth.D.A.st === 1);
      await p.click('#inviteBtn');
      await p.waitForFunction(() => window.__booth.D.A.st === 0, null, {timeout:20000});
      await p.waitForTimeout(400);
      assert.equal(await p.evaluate(() => window.calls.length),2);
      await p.click('#invX');
      await p.waitForFunction(() => window.calls.length === 3);
      console.log('Next video waits until the host dismisses the invite.');
    }
    await p.close({runBeforeUnload:false});
  }
  console.log('Auto-DJ chose 121 over 91 BPM after 120 BPM on equal votes. Pin overrode fit.');
  await tv.close();
  await checkFairness(open,origin);
  await checkCast(browser,origin);
  assert.deepEqual(errors,[]);
}
(async () => {
  await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));
  let browser;
  try {
    browser = await chromium.launch({executablePath:process.env.BOOTH_CHROME || undefined,
      args:['--allow-loopback-in-peer-connection','--disable-background-networking','--enable-unsafe-swiftshader']});
    console.log('Browser',browser.version());
    await run(browser,'http://127.0.0.1:' + server.address().port);
  } finally { await browser?.close(); server.close(); }
})();

// Google SDK mock. Only Cast messages cross the test bus, never a stream.
async function checkCast(browser, origin) {
  const context = await browser.newContext({serviceWorkers:'block'}), errors = [];
  context.setDefaultTimeout(10000);
  context.on('page', p => p.on('pageerror', e => errors.push(e.message)));
  function sender() {
    const bus = new BroadcastChannel('fixture-cast');
    let listener, state;
    const session = {
      addMessageListener(ns, fn) { listener = fn; },
      removeMessageListener() { listener = null; },
      async sendMessage(ns, data) { bus.postMessage({ns, data, senderId:'host'}); }
    };
    bus.onmessage = e => listener?.(e.data.ns, JSON.stringify(e.data.reply));
    const ctx = {
      setOptions(opts) { window.chosenId = opts.receiverApplicationId; },
      addEventListener(type, fn) { state = fn; },
      async requestSession() { if (!window.available) throw Error('No TV'); },
      getCurrentSession() { return session; },
      endCurrentSession() { state({sessionState:'ended'}); }
    };
    window.chrome ||= {}; window.chrome.cast = {AutoJoinPolicy:{PAGE_SCOPED:'page'}};
    window.cast = {framework:{CastContext:{getInstance:()=>ctx},CastContextEventType:{SESSION_STATE_CHANGED:'changed'},SessionState:{SESSION_ENDED:'ended'}}};
    window.__onGCastApiAvailable(true);
  }
  function receiver() {
    const bus = new BroadcastChannel('fixture-cast');
    const ctx = {
      addCustomMessageListener(ns, fn) { bus.onmessage = e => { if (e.data.ns === ns) fn(e.data); }; },
      sendCustomMessage(ns, owner, reply) { bus.postMessage({ns, reply}); },
      start(opts) { window.receiverReady = opts.skipPlayersLoad; }
    };
    window.cast = {framework:{CastReceiverContext:{getInstance:()=>ctx},system:{MessageType:{JSON:'json'}}}};
  }
  let registered = false;
  await context.routeWebSocket(/.*/, ws => ws.close());
  await context.route('**/*', r => {
    const u = new URL(r.request().url());
    if (u.origin === origin && u.pathname === '/booth.html') {
      const source = files.get('/booth.html').toString();
      return r.fulfill({contentType:'text/html; charset=utf-8', body:registered ?
        source.replace('name="booth-cast-app-id" content=""','name="booth-cast-app-id" content="AABBCCDD"') : source});
    }
    if (u.origin === origin) return r.continue();
    if (u.hostname === 'www.gstatic.com' && /cast_(sender|receiver_framework)\.js$/.test(u.pathname)) {
      const fixture = u.pathname.includes('sender') ? sender : receiver;
      return r.fulfill({contentType:'text/javascript',body:'(' + fixture.toString() + ')()'});
    }
    return r.abort();
  });
  const host = await context.newPage();
  await host.goto(origin + '/'); await host.click('#stagePopBtn');
  assert.match(await host.innerText('#castNote'), /HDMI/);
  assert.equal(await host.locator('#castStart').isVisible(),false);
  const [second] = await Promise.all([host.waitForEvent('popup'),host.click('#tvWindow')]);
  await second.locator('#room').waitFor();
  await second.close();
  registered = true;
  await host.addInitScript(() => localStorage.setItem('booth.queue',JSON.stringify([{id:'BoothTest01',u:'test',title:'Test lantern',author:'Test'}])));
  await host.reload();
  const tv = await context.newPage();
  await tv.goto(origin + '/booth.html?receiver=1');
  await tv.waitForFunction(() => window.receiverReady);
  await host.click('#stagePopBtn'); await host.click('#castStart');
  await host.locator('#castNote',{hasText:'No TV connected'}).waitFor();
  assert.equal(await host.locator('#tvWindow').isEnabled(),true);
  await host.evaluate(() => { window.available = true; });
  await host.click('#castStart');
  await host.locator('#castNote',{hasText:'display connected'}).waitFor();
  assert.equal(await host.evaluate(() => window.chosenId),'AABBCCDD');
  await tv.locator('#rmUp',{hasText:'Test lantern'}).waitFor();
  assert.equal(await tv.locator('.vid iframe').count(),0);
  await host.click('#castStop');
  await host.locator('#castStart:enabled').waitFor();
  await context.close();
  assert.deepEqual(errors,[]);
  console.log('Connect TV opened a second display. Cast mocks verified failure, retry, receiver handshake, queue display and disconnect.');
}
