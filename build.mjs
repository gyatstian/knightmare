import { readFileSync, writeFileSync, readdirSync, watch } from 'node:fs';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const root = fileURLToPath(new URL('.', import.meta.url));
const src = join(root, 'src');
const out = join(root, 'knightmare.user.js');
const args = new Set(process.argv.slice(2));

function build() {
  const files = readdirSync(src).filter((f) => f.endsWith('.js')).sort();
  const [header, ...body] = files.map((f) => readFileSync(join(src, f), 'utf8').trimEnd());
  writeFileSync(out, `${header}\n\n(() => {\n  'use strict';\n\n${body.join('\n\n')}\n})();\n`);
}

build();

if (args.has('--serve') || args.has('--install')) {
  const port = Number(process.env.PORT) || 8788;
  createServer((req, res) => {
    if (req.url.split('?')[0] !== '/knightmare.user.js') {
      res.writeHead(404);
      res.end();
      return;
    }
    res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(readFileSync(out));
  }).listen(port, '127.0.0.1', () => {
    const url = `http://127.0.0.1:${port}/knightmare.user.js`;
    console.log(url);
    if (args.has('--install')) {
      spawn('helium-browser', [url], { detached: true, stdio: 'ignore' }).on('error', () => console.log(`open in browser: ${url}`)).unref();
    }
  });
}

if (args.has('--watch') || args.has('--serve') || args.has('--install')) {
  let timer;
  watch(src, () => {
    clearTimeout(timer);
    timer = setTimeout(() => { build(); console.log('built'); }, 60);
  });
}
