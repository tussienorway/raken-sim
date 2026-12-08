import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const DIST_DIR = path.join(ROOT_DIR, 'dist');
const CONFIG_DIR = path.join(os.homedir(), '.config', 'raken-sim');
const CALIBRATION_PATH = path.join(CONFIG_DIR, 'interlink-calibration.json');

const PORT = Number(process.env.PORT || 8795);
const DEV_MODE = process.argv.includes('--dev');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.glb': 'model/gltf-binary',
  '.gltf': 'model/gltf+json',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.wasm': 'application/wasm',
};

let hardwareState = {
  connected: false,
  device: '',
  name: 'Searching for RealFlight InterLink Plus...',
  vidPid: '',
  axes: {},
  axisMeta: {},
  buttons: {},
  ts: Date.now() / 1000,
  packetCount: 0,
};

function readSavedCalibration() {
  try {
    if (!fs.existsSync(CALIBRATION_PATH)) return null;
    const raw = fs.readFileSync(CALIBRATION_PATH, 'utf8');
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function writeSavedCalibration(data) {
  fs.mkdirSync(CONFIG_DIR, { recursive: true });
  fs.writeFileSync(CALIBRATION_PATH, JSON.stringify(data, null, 2) + '\n', 'utf8');
}

function sendJson(res, statusCode, body) {
  const payload = JSON.stringify(body);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(payload);
}

function serveStatic(req, res) {
  const reqUrl = new URL(req.url || '/', `http://127.0.0.1:${PORT}`);
  let relPath = decodeURIComponent(reqUrl.pathname);
  if (relPath === '/') relPath = '/index.html';
  const safePath = path.normalize(relPath).replace(/^(\.\.(\/|\\|$))+/, '');
  const fullPath = path.join(DIST_DIR, safePath);

  if (!fullPath.startsWith(DIST_DIR)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }

  let target = fullPath;
  if (!fs.existsSync(target) || fs.statSync(target).isDirectory()) {
    target = path.join(DIST_DIR, 'index.html');
  }
  if (!fs.existsSync(target)) {
    res.writeHead(404);
    res.end('Build not found. Run npm run build first.');
    return;
  }

  const ext = path.extname(target).toLowerCase();
  res.writeHead(200, {
    'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
  });
  fs.createReadStream(target).pipe(res);
}

async function main() {
  let viteServer = null;

  const server = http.createServer(async (req, res) => {
    const reqUrl = new URL(req.url || '/', `http://127.0.0.1:${PORT}`);

    if (req.method === 'GET' && reqUrl.pathname === '/api/hardware') {
      sendJson(res, 200, {
        ...hardwareState,
        source: 'evdev',
        calibrationExists: fs.existsSync(CALIBRATION_PATH),
      });
      return;
    }

    if (req.method === 'GET' && reqUrl.pathname === '/api/calibration') {
      sendJson(res, 200, {
        calibration: readSavedCalibration(),
        path: CALIBRATION_PATH,
      });
      return;
    }

    if (req.method === 'POST' && reqUrl.pathname === '/api/calibration') {
      let body = '';
      req.on('data', (chunk) => {
        body += chunk;
        if (body.length > 64 * 1024) req.destroy();
      });
      req.on('end', () => {
        try {
          const parsed = JSON.parse(body || '{}');
          if (!parsed || typeof parsed !== 'object' || !parsed.axes) {
            sendJson(res, 400, { error: 'Invalid calibration payload' });
            return;
          }
          writeSavedCalibration(parsed);
          sendJson(res, 200, { ok: true, calibration: parsed, path: CALIBRATION_PATH });
        } catch (err) {
          sendJson(res, 400, { error: String(err) });
        }
      });
      return;
    }

    if (req.method === 'DELETE' && reqUrl.pathname === '/api/calibration') {
      try {
        if (fs.existsSync(CALIBRATION_PATH)) fs.unlinkSync(CALIBRATION_PATH);
        sendJson(res, 200, { ok: true });
      } catch (err) {
        sendJson(res, 500, { error: String(err) });
      }
      return;
    }

    if (viteServer) {
      viteServer.middlewares(req, res, () => {
        res.writeHead(404);
        res.end('Not found');
      });
      return;
    }

    serveStatic(req, res);
  });

  if (DEV_MODE) {
    const { createServer: createViteServer } = await import('vite');
    viteServer = await createViteServer({
      root: ROOT_DIR,
      server: { middlewareMode: true },
      appType: 'spa',
    });
  }

  const wss = new WebSocketServer({ server, path: '/ws/interlink' });
  const clients = new Set();

  wss.on('connection', (ws) => {
    clients.add(ws);
    ws.send(JSON.stringify({ type: 'snapshot', ...hardwareState }));
    ws.on('close', () => clients.delete(ws));
  });

  function broadcast(payloadStr) {
    for (const client of clients) {
      if (client.readyState === 1) {
        client.send(payloadStr);
      }
    }
  }

  const pyScript = path.join(__dirname, 'evdev_interlink.py');
  const pyProc = spawn('python3', ['-u', pyScript], {
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  let stdoutBuf = '';
  pyProc.stdout.on('data', (chunk) => {
    stdoutBuf += chunk.toString('utf8');
    let nlIdx;
    while ((nlIdx = stdoutBuf.indexOf('\n')) >= 0) {
      const line = stdoutBuf.slice(0, nlIdx).trim();
      stdoutBuf = stdoutBuf.slice(nlIdx + 1);
      if (!line) continue;
      try {
        const msg = JSON.parse(line);
        if (msg.type === 'snapshot') {
          hardwareState = {
            ...hardwareState,
            connected: Boolean(msg.connected),
            device: msg.device || '',
            name: msg.name || 'GREAT PLANES InterLink',
            vidPid: msg.vidPid || '',
            axes: msg.axes || {},
            axisMeta: msg.axisMeta || {},
            buttons: msg.buttons || {},
            ts: msg.ts || Date.now() / 1000,
            packetCount: hardwareState.packetCount + 1,
          };
          broadcast(JSON.stringify({ type: 'snapshot', ...hardwareState }));
        } else if (msg.type === 'frame') {
          hardwareState = {
            ...hardwareState,
            connected: true,
            axes: msg.axes || hardwareState.axes,
            buttons: msg.buttons || hardwareState.buttons,
            ts: msg.ts || Date.now() / 1000,
            packetCount: hardwareState.packetCount + 1,
          };
          broadcast(
            JSON.stringify({
              type: 'frame',
              axes: hardwareState.axes,
              buttons: hardwareState.buttons,
              ts: hardwareState.ts,
              packetCount: hardwareState.packetCount,
            })
          );
        } else if (msg.type === 'status') {
          hardwareState = {
            ...hardwareState,
            connected: Boolean(msg.connected),
            device: msg.device || hardwareState.device,
            name: msg.name || hardwareState.name,
            vidPid: msg.vidPid || hardwareState.vidPid,
            ts: msg.ts || Date.now() / 1000,
          };
          broadcast(JSON.stringify({ type: 'status', ...hardwareState }));
        }
      } catch {
        // Ignore malformed partial line
      }
    }
  });

  pyProc.stderr.on('data', (chunk) => {
    process.stderr.write(`[evdev_interlink] ${chunk.toString('utf8')}`);
  });

  const cleanup = () => {
    try {
      pyProc.kill('SIGTERM');
    } catch {
      // ignore
    }
    server.close();
    process.exit(0);
  };
  process.on('SIGINT', cleanup);
  process.on('SIGTERM', cleanup);

  server.listen(PORT, '127.0.0.1', () => {
    console.log(`[raken-sim] Listening on http://127.0.0.1:${PORT} (mode=${DEV_MODE ? 'dev' : 'prod'})`);
  });
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
