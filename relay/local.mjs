import {readFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import {fileURLToPath} from 'node:url';
import {Miniflare} from 'miniflare';

export async function start(ephemeral = false) {
  let html = await readFile(new URL('../booth.html', import.meta.url), 'utf8');
  const server = createServer((req, res) => {
    if (req.url !== '/booth.html') return res.writeHead(404).end();
    res.writeHead(200, {'Content-Type': 'text/html; charset=utf-8'}).end(html);
  });
  await new Promise(resolve => server.listen(ephemeral ? 0 : 8090, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + server.address().port;
  const url = origin + '/booth.html';
  const runtime = new Miniflare({
    modules: true, scriptPath: fileURLToPath(new URL('./worker.mjs', import.meta.url)),
    compatibilityDate: '2026-03-01', host: '127.0.0.1', port: ephemeral ? 0 : 8787,
    bindings: {BOOTH_ORIGINS: origin}, durableObjects: {ROOMS: {className: 'PartyRoom', useSQLite: true}}
  });
  async function stop() {
    server.close();
    await runtime.dispose();
  }
  try {
    const endpoint = 'ws://' + (await runtime.ready).host + '/booth';
    html = html.replace('<head>', '<head><meta name="booth-relay" content="' + endpoint + '">');
    return {origin, url, endpoint, stop};
  } catch (error) {
    await stop();
    throw error;
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const {url, endpoint, stop} = await start();
  console.log('Open', url);
  console.log('Local guest relay ready at', endpoint);
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
}
