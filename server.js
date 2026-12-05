const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');

const PORT = process.env.PORT || 3000;
const DATA_DIR = path.join(__dirname, 'data');
const STORE_PATH = path.join(DATA_DIR, 'store.json');
const QR_PATH = path.join(DATA_DIR, 'payment-qr.png');
const RECEIPTS_DIR = path.join(DATA_DIR, 'receipts');
const PUBLIC_DIR = path.join(__dirname, 'public');

if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
if (!fs.existsSync(RECEIPTS_DIR)) fs.mkdirSync(RECEIPTS_DIR, { recursive: true });

function getLocalDateStr() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

const DEFAULT_STORE = {
  adminPin: '011219',
  activeProfile: 'none', // 'none' | 'owner' | 'brother'
  account: {
    username: 'brother',
    displayName: 'Brother',
    balanceSeconds: 0,          // Paid banked time (never expires)
    dailyFreeSeconds: 30 * 60,  // Daily free 30 mins (expires each day, no rollover)
    dailyFreeDate: getLocalDateStr(),
    totalUsedSeconds: 0,
    status: 'locked',           // 'active' | 'locked' | 'owner'
    lastTickAt: null,
    lockedAt: Date.now(),
    shutdownMinutes: 2
  },
  vouchers: [], // { code, minutes, createdAt, usedAt, usedBy }
  paymentRequests: [], // { id, minutes, amount, referenceNo, hasReceipt, status: 'pending'|'approved'|'rejected', createdAt, resolvedAt }
  logs: [],     // { time, type, message }
  settings: {
    dailyFreeMinutes: 30,
    ratePerHour: 14,
    currency: 'PHP',
    paymentNote: 'Free 30 mins/day (expires daily) • PHP 14/hr after. Scan QR to pay or enter a voucher code.'
  }
};

function loadStore() {
  if (!fs.existsSync(STORE_PATH)) {
    fs.writeFileSync(STORE_PATH, JSON.stringify(DEFAULT_STORE, null, 2));
    return JSON.parse(JSON.stringify(DEFAULT_STORE));
  }
  try {
    const raw = fs.readFileSync(STORE_PATH, 'utf8');
    const parsed = JSON.parse(raw);
    const merged = {
      ...DEFAULT_STORE,
      ...parsed,
      account: { ...DEFAULT_STORE.account, ...(parsed.account || {}) },
      settings: { ...DEFAULT_STORE.settings, ...(parsed.settings || {}) }
    };
    return merged;
  } catch {
    return JSON.parse(JSON.stringify(DEFAULT_STORE));
  }
}

let store = loadStore();

function saveStore() {
  fs.writeFileSync(STORE_PATH, JSON.stringify(store, null, 2));
}

function addLog(type, message) {
  store.logs.unshift({
    time: new Date().toISOString(),
    type,
    message
  });
  if (store.logs.length > 200) store.logs.length = 200;
}

// Reset brother's daily free 30 mins if it's a new day (never carries over)
function ensureDailyFreeReset() {
  const today = getLocalDateStr();
  if (store.account.dailyFreeDate !== today) {
    const freeMins = Number(store.settings.dailyFreeMinutes) || 30;
    store.account.dailyFreeDate = today;
    store.account.dailyFreeSeconds = freeMins * 60;
    addLog('daily', `New day (${today}): Daily free ${freeMins} mins reset.`);
    saveStore();
  }
}

ensureDailyFreeReset();

function getTotalAvailableSeconds() {
  ensureDailyFreeReset();
  return (store.account.dailyFreeSeconds || 0) + (store.account.balanceSeconds || 0);
}

// Tick active session every second (only when Brother is active; Owner is free!)
setInterval(() => {
  ensureDailyFreeReset();
  const acc = store.account;
  if (store.activeProfile === 'brother' && acc.status === 'active') {
    const now = Date.now();
    const elapsedSec = acc.lastTickAt ? Math.floor((now - acc.lastTickAt) / 1000) : 1;
    if (elapsedSec >= 1) {
      acc.lastTickAt = now;
      let remainingToDeduct = elapsedSec;

      // 1. Use daily free time first
      if (acc.dailyFreeSeconds > 0) {
        const deductFree = Math.min(acc.dailyFreeSeconds, remainingToDeduct);
        acc.dailyFreeSeconds -= deductFree;
        acc.totalUsedSeconds += deductFree;
        remainingToDeduct -= deductFree;
      }

      // 2. Then use paid banked balance
      if (remainingToDeduct > 0 && acc.balanceSeconds > 0) {
        const deductPaid = Math.min(acc.balanceSeconds, remainingToDeduct);
        acc.balanceSeconds -= deductPaid;
        acc.totalUsedSeconds += deductPaid;
        remainingToDeduct -= deductPaid;
      }

      // 3. Lock if both are 0
      if (acc.dailyFreeSeconds <= 0 && acc.balanceSeconds <= 0) {
        acc.dailyFreeSeconds = 0;
        acc.balanceSeconds = 0;
        acc.status = 'locked';
        store.activeProfile = 'none';
        acc.lockedAt = now;
        acc.lastTickAt = null;
        addLog('lock', 'Time expired — PC locked.');
      }
      saveStore();
    }
  }
}, 1000);

function getShutdownRemainingSeconds() {
  ensureDailyFreeReset();
  const acc = store.account;
  if (store.activeProfile === 'owner' || acc.status === 'owner') return null;
  if (acc.status !== 'locked') return null;
  if (!acc.lockedAt) return acc.shutdownMinutes * 60;
  const elapsed = Math.floor((Date.now() - acc.lockedAt) / 1000);
  return Math.max(0, acc.shutdownMinutes * 60 - elapsed);
}

function getPublicStatus() {
  ensureDailyFreeReset();
  const acc = store.account;
  const totalAvailableSeconds = getTotalAvailableSeconds();
  return {
    activeProfile: store.activeProfile, // 'none' | 'owner' | 'brother'
    username: acc.username,
    displayName: acc.displayName,
    dailyFreeSeconds: acc.dailyFreeSeconds,
    dailyFreeDate: acc.dailyFreeDate,
    balanceSeconds: acc.balanceSeconds,
    totalAvailableSeconds,
    totalUsedSeconds: acc.totalUsedSeconds,
    status: store.activeProfile === 'owner' ? 'owner' : acc.status,
    shutdownRemainingSeconds: getShutdownRemainingSeconds(),
    shutdownMinutes: acc.shutdownMinutes,
    hasQr: fs.existsSync(QR_PATH),
    settings: store.settings
  };
}

function generateVoucherCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const seg = (n) => {
    let s = '';
    for (let i = 0; i < n; i++) s += chars[crypto.randomInt(0, chars.length)];
    return s;
  };
  return `PC-${seg(4)}-${seg(4)}`;
}

function parseBody(req) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', (chunk) => {
      body += chunk;
      if (body.length > 10 * 1024 * 1024) {
        reject(new Error('Payload too large'));
        req.destroy();
      }
    });
    req.on('end', () => {
      if (!body) return resolve({});
      try {
        resolve(JSON.parse(body));
      } catch {
        reject(new Error('Invalid JSON'));
      }
    });
  });
}

function sendJson(res, status, data) {
  res.writeHead(status, {
    'Content-Type': 'application/json',
    'Cache-Control': 'no-store'
  });
  res.end(JSON.stringify(data));
}

function isAdmin(req) {
  const pin = req.headers['x-admin-pin'];
  return pin && String(pin) === String(store.adminPin);
}

function getLanIps() {
  const nets = os.networkInterfaces();
  const ips = [];
  for (const name of Object.keys(nets)) {
    for (const net of nets[name]) {
      if (net.family === 'IPv4' && !net.internal) {
        ips.push(net.address);
      }
    }
  }
  return ips;
}

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml'
};

const server = http.createServer(async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, x-admin-pin');
  res.setHeader('Access-Control-Allow-Private-Network', 'true');
  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    return res.end();
  }

  const url = new URL(req.url, `http://${req.headers.host}`);
  const pathname = url.pathname;

  try {
    // --- PUBLIC API ---
    if (req.method === 'GET' && pathname === '/api/status') {
      return sendJson(res, 200, getPublicStatus());
    }

    if (req.method === 'GET' && pathname === '/api/qr') {
      if (!fs.existsSync(QR_PATH)) {
        res.writeHead(404);
        return res.end('No QR uploaded');
      }
      res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'no-store' });
      return fs.createReadStream(QR_PATH).pipe(res);
    }

    if (req.method === 'GET' && pathname.startsWith('/api/receipts/')) {
      const id = path.basename(pathname);
      const rPath = path.join(RECEIPTS_DIR, `${id}.png`);
      if (!fs.existsSync(rPath)) {
        res.writeHead(404);
        return res.end('Receipt not found');
      }
      res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'no-store' });
      return fs.createReadStream(rPath).pipe(res);
    }

    if (req.method === 'GET' && pathname === '/api/payment-requests/latest') {
      const latest = (store.paymentRequests || [])[0] || null;
      return sendJson(res, 200, { latest });
    }

    if (req.method === 'POST' && pathname === '/api/payment-requests') {
      const { minutes, referenceNo, receiptDataUrl } = await parseBody(req);
      const mins = Math.round(Number(minutes));
      if (!Number.isFinite(mins) || mins <= 0) {
        return sendJson(res, 400, { error: 'Please select valid time.' });
      }
      const ref = String(referenceNo || '').trim();
      const hasReceipt = Boolean(receiptDataUrl && receiptDataUrl.startsWith('data:image/'));
      if (!ref && !hasReceipt) {
        return sendJson(res, 400, { error: 'Please upload a receipt screenshot or enter a reference number.' });
      }
      const id = `REQ-${Date.now()}-${crypto.randomInt(100, 999)}`;
      if (hasReceipt) {
        const base64 = receiptDataUrl.split(',')[1];
        fs.writeFileSync(path.join(RECEIPTS_DIR, `${id}.png`), Buffer.from(base64, 'base64'));
      }
      const rate = Number(store.settings.ratePerHour) || 14;
      const amount = Math.round((mins / 60) * rate * 100) / 100;
      const item = {
        id,
        minutes: mins,
        amount,
        referenceNo: ref,
        hasReceipt,
        status: 'pending',
        createdAt: new Date().toISOString(),
        resolvedAt: null
      };
      if (!Array.isArray(store.paymentRequests)) store.paymentRequests = [];
      store.paymentRequests.unshift(item);
      if (store.paymentRequests.length > 50) store.paymentRequests.length = 50;
      addLog('payment', `Brother submitted receipt for ${mins} mins (${store.settings.currency} ${amount})${ref ? ' Ref: ' + ref : ''}.`);
      saveStore();
      return sendJson(res, 200, { ok: true, request: item });
    }

    if (req.method === 'POST' && pathname === '/api/redeem') {
      const { code } = await parseBody(req);
      const clean = String(code || '').trim().toUpperCase();
      const voucher = store.vouchers.find((v) => v.code === clean && !v.usedAt);
      if (!voucher) {
        return sendJson(res, 400, { error: 'Invalid or already used voucher code.' });
      }
      voucher.usedAt = new Date().toISOString();
      voucher.usedBy = store.account.username;
      store.account.balanceSeconds += voucher.minutes * 60;
      store.activeProfile = 'brother';
      store.account.status = 'active';
      store.account.lastTickAt = Date.now();
      store.account.lockedAt = null;
      addLog('voucher', `Redeemed ${voucher.code} (+${voucher.minutes} mins paid time).`);
      saveStore();
      return sendJson(res, 200, { ok: true, minutes: voucher.minutes, status: getPublicStatus() });
    }

    if (req.method === 'POST' && pathname === '/api/session/pause') {
      if (store.activeProfile === 'owner') {
        store.activeProfile = 'none';
        store.account.status = 'locked';
        store.account.lastTickAt = null;
        store.account.lockedAt = Date.now();
        addLog('owner', 'Owner locked the PC.');
        saveStore();
      } else if (store.account.status === 'active') {
        store.activeProfile = 'none';
        store.account.status = 'locked';
        store.account.lastTickAt = null;
        store.account.lockedAt = Date.now();
        addLog('pause', 'Brother paused & locked session. Remaining time saved.');
        saveStore();
      }
      return sendJson(res, 200, { ok: true, status: getPublicStatus() });
    }

    if (req.method === 'POST' && pathname === '/api/session/resume') {
      ensureDailyFreeReset();
      if (getTotalAvailableSeconds() <= 0) {
        return sendJson(res, 400, { error: 'No free or paid time remaining. Please load time first.' });
      }
      store.activeProfile = 'brother';
      store.account.status = 'active';
      store.account.lastTickAt = Date.now();
      store.account.lockedAt = null;
      addLog('resume', 'Brother started/resumed session.');
      saveStore();
      return sendJson(res, 200, { ok: true, status: getPublicStatus() });
    }

    // --- OWNER PROFILE LOGIN (FREE USE) ---
    if (req.method === 'POST' && pathname === '/api/owner/login') {
      const { pin } = await parseBody(req);
      if (String(pin) !== String(store.adminPin)) {
        return sendJson(res, 401, { error: 'Incorrect Admin PIN' });
      }
      store.activeProfile = 'owner';
      store.account.status = 'owner';
      store.account.lastTickAt = null;
      store.account.lockedAt = null;
      addLog('owner', 'Owner logged in (Free Mode).');
      saveStore();
      return sendJson(res, 200, { ok: true, status: getPublicStatus() });
    }

    // --- ADMIN API ---
    if (pathname.startsWith('/api/admin/')) {
      if (req.method === 'POST' && pathname === '/api/admin/login') {
        const { pin } = await parseBody(req);
        if (String(pin) === String(store.adminPin)) {
          return sendJson(res, 200, { ok: true });
        }
        return sendJson(res, 401, { error: 'Incorrect Admin PIN' });
      }

      if (!isAdmin(req)) {
        return sendJson(res, 401, { error: 'Unauthorized' });
      }

      if (req.method === 'GET' && pathname === '/api/admin/dashboard') {
        return sendJson(res, 200, {
          status: getPublicStatus(),
          vouchers: store.vouchers.slice(0, 50),
          paymentRequests: (store.paymentRequests || []).slice(0, 30),
          logs: store.logs.slice(0, 50),
          lanIps: getLanIps(),
          port: PORT
        });
      }

      if (req.method === 'POST' && pathname === '/api/admin/payment-requests/approve') {
        const { id } = await parseBody(req);
        const item = (store.paymentRequests || []).find((r) => r.id === id && r.status === 'pending');
        if (!item) return sendJson(res, 404, { error: 'Pending request not found.' });
        item.status = 'approved';
        item.resolvedAt = new Date().toISOString();
        store.account.balanceSeconds += item.minutes * 60;
        if (store.activeProfile !== 'owner') {
          store.activeProfile = 'brother';
          store.account.status = 'active';
          store.account.lastTickAt = Date.now();
          store.account.lockedAt = null;
        }
        addLog('admin', `Approved payment ${item.id} (+${item.minutes} mins paid time).`);
        saveStore();
        return sendJson(res, 200, { ok: true, status: getPublicStatus() });
      }

      if (req.method === 'POST' && pathname === '/api/admin/payment-requests/reject') {
        const { id } = await parseBody(req);
        const item = (store.paymentRequests || []).find((r) => r.id === id && r.status === 'pending');
        if (!item) return sendJson(res, 404, { error: 'Pending request not found.' });
        item.status = 'rejected';
        item.resolvedAt = new Date().toISOString();
        addLog('admin', `Rejected payment ${item.id}.`);
        saveStore();
        return sendJson(res, 200, { ok: true });
      }

      if (req.method === 'POST' && pathname === '/api/admin/owner-mode') {
        store.activeProfile = 'owner';
        store.account.status = 'owner';
        store.account.lastTickAt = null;
        store.account.lockedAt = null;
        addLog('owner', 'Switched to Owner Mode (Free) from Admin Dashboard.');
        saveStore();
        return sendJson(res, 200, { ok: true, status: getPublicStatus() });
      }

      if (req.method === 'POST' && pathname === '/api/admin/add-time') {
        const { minutes, autoUnlock = true } = await parseBody(req);
        const mins = Number(minutes);
        if (!Number.isFinite(mins) || mins === 0) {
          return sendJson(res, 400, { error: 'Invalid minutes value' });
        }
        store.account.balanceSeconds = Math.max(0, store.account.balanceSeconds + Math.round(mins * 60));
        if (mins > 0 && autoUnlock && store.activeProfile !== 'owner' && getTotalAvailableSeconds() > 0) {
          store.activeProfile = 'brother';
          store.account.status = 'active';
          store.account.lastTickAt = Date.now();
          store.account.lockedAt = null;
        } else if (getTotalAvailableSeconds() === 0 && store.activeProfile !== 'owner') {
          store.activeProfile = 'none';
          store.account.status = 'locked';
          store.account.lastTickAt = null;
          store.account.lockedAt = Date.now();
        }
        addLog('admin', `Admin ${mins > 0 ? 'added' : 'deducted'} ${Math.abs(mins)} mins paid time.`);
        saveStore();
        return sendJson(res, 200, { ok: true, status: getPublicStatus() });
      }

      if (req.method === 'POST' && pathname === '/api/admin/lock') {
        store.activeProfile = 'none';
        store.account.status = 'locked';
        store.account.lastTickAt = null;
        store.account.lockedAt = Date.now();
        addLog('admin', 'Admin locked the PC.');
        saveStore();
        return sendJson(res, 200, { ok: true, status: getPublicStatus() });
      }

      if (req.method === 'POST' && pathname === '/api/admin/unlock') {
        ensureDailyFreeReset();
        if (getTotalAvailableSeconds() <= 0) {
          return sendJson(res, 400, { error: 'Brother has 0 time left. Add time or use Owner Mode.' });
        }
        store.activeProfile = 'brother';
        store.account.status = 'active';
        store.account.lastTickAt = Date.now();
        store.account.lockedAt = null;
        addLog('admin', 'Admin unlocked PC for Brother.');
        saveStore();
        return sendJson(res, 200, { ok: true, status: getPublicStatus() });
      }

      if (req.method === 'POST' && pathname === '/api/admin/vouchers') {
        const { minutes, count = 1 } = await parseBody(req);
        const mins = Number(minutes);
        const qty = Math.min(20, Math.max(1, Number(count) || 1));
        if (!Number.isFinite(mins) || mins <= 0) {
          return sendJson(res, 400, { error: 'Invalid minutes' });
        }
        const created = [];
        for (let i = 0; i < qty; i++) {
          const v = {
            code: generateVoucherCode(),
            minutes: Math.round(mins),
            createdAt: new Date().toISOString(),
            usedAt: null,
            usedBy: null
          };
          store.vouchers.unshift(v);
          created.push(v);
        }
        addLog('admin', `Generated ${qty} voucher(s) for ${mins} mins each.`);
        saveStore();
        return sendJson(res, 200, { ok: true, created });
      }

      if (req.method === 'POST' && pathname === '/api/admin/qr') {
        const { dataUrl } = await parseBody(req);
        if (!dataUrl || !dataUrl.startsWith('data:image/')) {
          return sendJson(res, 400, { error: 'Invalid image data' });
        }
        const base64 = dataUrl.split(',')[1];
        fs.writeFileSync(QR_PATH, Buffer.from(base64, 'base64'));
        addLog('admin', 'Updated payment QR code.');
        saveStore();
        return sendJson(res, 200, { ok: true });
      }

      if (req.method === 'POST' && pathname === '/api/admin/settings') {
        const { adminPin, ratePerHour, currency, paymentNote, shutdownMinutes, dailyFreeMinutes } = await parseBody(req);
        if (adminPin && String(adminPin).trim().length >= 4) {
          store.adminPin = String(adminPin).trim();
        }
        if (Number.isFinite(Number(ratePerHour))) store.settings.ratePerHour = Number(ratePerHour);
        if (Number.isFinite(Number(dailyFreeMinutes)) && Number(dailyFreeMinutes) >= 0) {
          store.settings.dailyFreeMinutes = Number(dailyFreeMinutes);
        }
        if (currency) store.settings.currency = String(currency).trim();
        if (paymentNote !== undefined) store.settings.paymentNote = String(paymentNote);
        if (Number.isFinite(Number(shutdownMinutes)) && Number(shutdownMinutes) >= 1) {
          store.account.shutdownMinutes = Number(shutdownMinutes);
        }
        addLog('admin', 'Updated settings.');
        saveStore();
        return sendJson(res, 200, { ok: true });
      }
    }

    // --- STATIC FILES ---
    let filePath = pathname === '/' ? '/index.html' : pathname === '/admin' ? '/admin.html' : pathname;
    const safePath = path.normalize(filePath).replace(/^(\.\.[/\\])+/, '');
    const fullPath = path.join(PUBLIC_DIR, safePath);
    if (fs.existsSync(fullPath) && fs.statSync(fullPath).isFile()) {
      const ext = path.extname(fullPath);
      res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
      return fs.createReadStream(fullPath).pipe(res);
    }

    res.writeHead(404);
    res.end('Not Found');
  } catch (err) {
    sendJson(res, 500, { error: err.message });
  }
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`\n========================================`);
  console.log(`  PC Timer Server is running!`);
  console.log(`  Local:   http://localhost:${PORT}`);
  console.log(`  Admin:   http://localhost:${PORT}/admin`);
  const ips = getLanIps();
  if (ips.length) {
    console.log(`  Phone/LAN Admin: http://${ips[0]}:${PORT}/admin`);
  }
  console.log(`  Default Admin PIN: ${store.adminPin}`);
  console.log(`  Rate: Free ${store.settings.dailyFreeMinutes}m/day, then ${store.settings.currency} ${store.settings.ratePerHour}/hr`);
  console.log(`========================================\n`);
});
