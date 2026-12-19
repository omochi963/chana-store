const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const db = require('./db');

const app = express();
const PORT = process.env.PORT || 3000;

const ADMIN_USER = process.env.ADMIN_USER || 'admin';
const ADMIN_PASS = process.env.ADMIN_PASS || 'changeme';
const STRIPE_SECRET_KEY = process.env.STRIPE_SECRET_KEY || '';
const STRIPE_WEBHOOK_SECRET = process.env.STRIPE_WEBHOOK_SECRET || '';
const APP_URL = (process.env.APP_URL || '').replace(/\/+$/, '');

function splitTags(raw) {
  return [
    ...new Set(
      String(raw || '')
        .split(/[,、#\s]+/)
        .map((t) => t.trim())
        .filter(Boolean),
    ),
  ];
}

function generateUniqueOrderNumber() {
  const alphabet = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
  const existsStmt = db.prepare('SELECT 1 FROM orders WHERE order_number = ?');

  for (let attempt = 0; attempt < 30; attempt++) {
    const bytes = crypto.randomBytes(8);
    let code = 'CH-';
    for (let i = 0; i < bytes.length; i++) {
      code += alphabet[bytes[i] % alphabet.length];
    }
    if (!existsStmt.get(code)) {
      return code;
    }
  }
  return `CH-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
}

function ensureOrderColumns() {
  const cols = db
    .prepare('PRAGMA table_info(orders)')
    .all()
    .map((c) => c.name);
  if (!cols.includes('stripe_session_id')) {
    db.exec(
      "ALTER TABLE orders ADD COLUMN stripe_session_id TEXT NOT NULL DEFAULT ''",
    );
  }
  if (!cols.includes('stock_deducted')) {
    db.exec(
      'ALTER TABLE orders ADD COLUMN stock_deducted INTEGER NOT NULL DEFAULT 0',
    );
  }
  if (!cols.includes('customer_phone')) {
    db.exec(
      "ALTER TABLE orders ADD COLUMN customer_phone TEXT NOT NULL DEFAULT ''",
    );
  }
  if (!cols.includes('order_number')) {
    db.exec(
      "ALTER TABLE orders ADD COLUMN order_number TEXT NOT NULL DEFAULT ''",
    );
  }
  db.exec(
    "CREATE UNIQUE INDEX IF NOT EXISTS idx_orders_order_number_unique ON orders(order_number) WHERE order_number <> ''",
  );

  const rowsWithoutNum = db
    .prepare(
      "SELECT id FROM orders WHERE order_number = '' OR order_number IS NULL",
    )
    .all();
  const updateNumStmt = db.prepare(
    'UPDATE orders SET order_number = ? WHERE id = ?',
  );
  for (const r of rowsWithoutNum) {
    updateNumStmt.run(generateUniqueOrderNumber(), r.id);
  }
}
ensureOrderColumns();

function verifyStripeWebhookSignature(rawBodyBuffer, sigHeader, secret) {
  if (!secret || !sigHeader || !Buffer.isBuffer(rawBodyBuffer)) {
    return false;
  }

  const parts = String(sigHeader).split(',');
  let timestamp = '';
  const signatures = [];

  for (const part of parts) {
    const [k, v] = part.split('=');
    if (k === 't') timestamp = v;
    if (k === 'v1' && v) signatures.push(v);
  }

  if (!timestamp || signatures.length === 0) {
    return false;
  }

  const signedPayload = `${timestamp}.${rawBodyBuffer.toString('utf8')}`;
  const expectedHex = crypto
    .createHmac('sha256', secret)
    .update(signedPayload, 'utf8')
    .digest('hex');
  const expectedBuf = Buffer.from(expectedHex, 'utf8');

  return signatures.some((sig) => {
    const sigBuf = Buffer.from(sig, 'utf8');
    return (
      sigBuf.length === expectedBuf.length &&
      crypto.timingSafeEqual(sigBuf, expectedBuf)
    );
  });
}

function getBaseUrl(req) {
  if (APP_URL) return APP_URL;
  const proto = req.headers['x-forwarded-proto'] || req.protocol || 'http';
  const host = req.get('host');
  return `${proto}://${host}`;
}

async function createStripeCheckoutSession({
  orderId,
  orderNumber,
  items,
  customerEmail,
  baseUrl,
}) {
  if (!STRIPE_SECRET_KEY) {
    throw new Error('STRIPE_SECRET_KEY が設定されていません');
  }

  const params = new URLSearchParams();
  params.append('mode', 'payment');
  params.append(
    'success_url',
    `${baseUrl}/?checkout=success&order_id=${orderId}&session_id={CHECKOUT_SESSION_ID}#sec-cart-page`,
  );
  params.append(
    'cancel_url',
    `${baseUrl}/?checkout=cancel&order_id=${orderId}#sec-cart-page`,
  );
  params.append('client_reference_id', String(orderId));
  params.append('metadata[order_id]', String(orderId));
  if (orderNumber) {
    params.append('metadata[order_number]', String(orderNumber));
  }
  if (customerEmail) {
    params.append('customer_email', String(customerEmail).trim());
  }

  items.forEach((item, index) => {
    params.append(`line_items[${index}][price_data][currency]`, 'jpy');
    params.append(
      `line_items[${index}][price_data][product_data][name]`,
      String(item.title),
    );
    params.append(
      `line_items[${index}][price_data][unit_amount]`,
      String(Math.round(Number(item.price))),
    );
    params.append(
      `line_items[${index}][quantity]`,
      String(Math.round(Number(item.qty))),
    );
  });

  const stripeRes = await fetch('https://api.stripe.com/v1/checkout/sessions', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${STRIPE_SECRET_KEY}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: params.toString(),
  });

  const sessionData = await stripeRes.json();
  if (!stripeRes.ok || !sessionData.url) {
    throw new Error(
      sessionData?.error?.message ||
        'Stripe Checkout セッションの作成に失敗しました',
    );
  }

  return sessionData;
}

async function fetchStripeCheckoutSession(sessionId) {
  if (!STRIPE_SECRET_KEY) {
    throw new Error('STRIPE_SECRET_KEY が設定されていません');
  }

  const stripeRes = await fetch(
    `https://api.stripe.com/v1/checkout/sessions/${encodeURIComponent(sessionId)}`,
    {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${STRIPE_SECRET_KEY}`,
      },
    },
  );

  const sessionData = await stripeRes.json();
  if (!stripeRes.ok) {
    throw new Error(
      sessionData?.error?.message || 'Stripe 決済状況の確認に失敗しました',
    );
  }

  return sessionData;
}

function finalizePaidOrderTx(orderId, stripeSessionId) {
  const tx = db.transaction((targetOrderId, sessionId) => {
    const order = db
      .prepare('SELECT * FROM orders WHERE id = ?')
      .get(targetOrderId);
    if (!order) {
      throw new Error('注文が見つかりません');
    }

    if (Number(order.stock_deducted) === 1) {
      return {
        alreadyFinalized: true,
        orderId: order.id,
        orderNumber: order.order_number,
        status: order.status,
      };
    }

    const orderItems = JSON.parse(order.items_json || '[]');
    for (const item of orderItems) {
      const productId = Number(item.productId);
      const qty = Math.max(1, Math.round(Number(item.qty) || 1));
      const prod = db
        .prepare('SELECT * FROM products WHERE id = ?')
        .get(productId);

      if (!prod) {
        throw new Error(`商品「${item.title}」が見つかりません`);
      }
      if (Number(prod.stock) < qty) {
        throw new Error(
          `「${prod.title}」の在庫が不足しています（残り${prod.stock}点）`,
        );
      }
    }

    for (const item of orderItems) {
      const productId = Number(item.productId);
      const qty = Math.max(1, Math.round(Number(item.qty) || 1));
      db.prepare('UPDATE products SET stock = stock - ? WHERE id = ?').run(
        qty,
        productId,
      );
    }

    db.prepare(
      `
      UPDATE orders
      SET status = '新規注文',
          stock_deducted = 1,
          stripe_session_id = CASE WHEN ? != '' THEN ? ELSE stripe_session_id END
      WHERE id = ?
    `,
    ).run(sessionId || '', sessionId || '', targetOrderId);

    return {
      alreadyFinalized: false,
      orderId: order.id,
      orderNumber: order.order_number,
      status: '新規注文',
    };
  });

  return tx(orderId, stripeSessionId);
}

app.post(
  '/api/webhooks/stripe',
  express.raw({ type: 'application/json' }),
  (req, res) => {
    const sigHeader = req.headers['stripe-signature'];
    if (!STRIPE_WEBHOOK_SECRET) {
      return res.status(500).send('STRIPE_WEBHOOK_SECRET is not configured');
    }

    const isValid = verifyStripeWebhookSignature(
      req.body,
      sigHeader,
      STRIPE_WEBHOOK_SECRET,
    );
    if (!isValid) {
      return res.status(400).send('Invalid Stripe webhook signature');
    }

    let event;
    try {
      event = JSON.parse(req.body.toString('utf8'));
    } catch (_) {
      return res.status(400).send('Invalid JSON payload');
    }

    try {
      if (
        event.type === 'checkout.session.completed' ||
        event.type === 'checkout.session.async_payment_succeeded'
      ) {
        const session = event.data?.object || {};
        if (session.payment_status === 'paid') {
          const rawOrderId =
            session.metadata?.order_id || session.client_reference_id;
          const orderId = Number(rawOrderId);
          if (Number.isInteger(orderId) && orderId > 0) {
            finalizePaidOrderTx(orderId, session.id || '');
          }
        }
      }

      return res.json({ received: true });
    } catch (err) {
      console.error('Webhook processing error:', err);
      return res.status(500).send('Webhook handler error');
    }
  },
);

app.use(express.json({ limit: '10mb' }));
app.use(express.static(path.join(__dirname, 'public')));

function basicAuth(req, res, next) {
  const authHeader = req.headers.authorization || '';
  if (!authHeader.startsWith('Basic ')) {
    res.set('WWW-Authenticate', 'Basic realm="Chana Store Admin"');
    return res.status(401).send('Authentication required');
  }

  const decoded = Buffer.from(authHeader.slice(6), 'base64').toString('utf8');
  const colonIdx = decoded.indexOf(':');
  const user = colonIdx >= 0 ? decoded.slice(0, colonIdx) : '';
  const pass = colonIdx >= 0 ? decoded.slice(colonIdx + 1) : '';

  const userBuf = Buffer.from(user);
  const expectedUserBuf = Buffer.from(ADMIN_USER);
  const passBuf = Buffer.from(pass);
  const expectedPassBuf = Buffer.from(ADMIN_PASS);

  const validUser =
    userBuf.length === expectedUserBuf.length &&
    crypto.timingSafeEqual(userBuf, expectedUserBuf);
  const validPass =
    passBuf.length === expectedPassBuf.length &&
    crypto.timingSafeEqual(passBuf, expectedPassBuf);

  if (!validUser || !validPass) {
    res.set('WWW-Authenticate', 'Basic realm="Chana Store Admin"');
    return res.status(401).send('Invalid credentials');
  }

  return next();
}

// [管理画面] 画像アップロード（ロゴ・ヘッダー・バナー用）
const uploadsDir = path.join(__dirname, 'public', 'uploads');
fs.mkdirSync(uploadsDir, { recursive: true });

app.post('/api/upload', basicAuth, (req, res) => {
  const { filename = 'upload.png', dataUrl = '' } = req.body || {};
  const match = String(dataUrl).match(
    /^data:image\/(png|jpe?g|gif|webp);base64,(.+)$/i,
  );
  if (!match) {
    return res
      .status(400)
      .json({ error: '対応していない画像形式です（PNG/JPG/GIF/WebP）' });
  }

  const ext =
    match[1].toLowerCase() === 'jpeg' ? 'jpg' : match[1].toLowerCase();
  const baseName =
    path
      .basename(String(filename), path.extname(String(filename)))
      .replace(/[^a-zA-Z0-9_-]/g, '')
      .slice(0, 32) || 'img';
  const savedName = `${Date.now()}-${baseName}.${ext}`;
  const outPath = path.join(uploadsDir, savedName);

  try {
    fs.writeFileSync(outPath, Buffer.from(match[2], 'base64'));
    return res.json({ url: `/uploads/${savedName}` });
  } catch (err) {
    console.error('Upload error:', err);
    return res.status(500).json({ error: '画像の保存に失敗しました' });
  }
});

// サイト設定取得
app.get('/api/settings', (req, res) => {
  const rows = db
    .prepare('SELECT setting_key, setting_value FROM site_settings')
    .all();
  const settings = {};
  for (const row of rows) {
    settings[row.setting_key] = row.setting_value;
  }
  res.json({ settings });
});

// [管理画面] サイト設定更新
app.put('/api/settings', basicAuth, (req, res) => {
  const updates = req.body && typeof req.body === 'object' ? req.body : {};
  const upsert = db.prepare(`
    INSERT INTO site_settings (setting_key, setting_value) VALUES (?, ?)
    ON CONFLICT(setting_key) DO UPDATE SET setting_value = excluded.setting_value
  `);

  const allowedKeys = [
    'logo_url',
    'banner_url',
    'banner_text',
    'header_image_url',
    'cart_icon_style',
    'search_icon_style',
    'icon_btn_size',
    'icon_size',
    'header_padding_v',
    'logo_desktop',
    'banner_height_desktop',
    'banner_height_mobile',
    'main_max_width',
    'section_gap',
  ];

  const saveTx = db.transaction((entries) => {
    for (const [k, v] of entries) {
      if (allowedKeys.includes(k)) {
        upsert.run(k, String(v ?? ''));
      }
    }
  });

  saveTx(Object.entries(updates));
  const rows = db
    .prepare('SELECT setting_key, setting_value FROM site_settings')
    .all();
  const settings = {};
  for (const row of rows) {
    settings[row.setting_key] = row.setting_value;
  }
  res.json({ settings });
});

// 商品一覧取得
app.get('/api/products', (req, res) => {
  const { q = '', category = '', popular = '', inStock = '' } = req.query;
  const conditions = [];
  const params = [];

  if (q.trim()) {
    conditions.push(
      '(title LIKE ? OR description LIKE ? OR category LIKE ? OR tags LIKE ?)',
    );
    const like = `%${q.trim()}%`;
    params.push(like, like, like, like);
  }
  if (category.trim()) {
    conditions.push('category = ?');
    params.push(category.trim());
  }
  if (popular === '1' || popular === 'true') {
    conditions.push('is_popular = 1');
  }
  if (inStock === '1' || inStock === 'true') {
    conditions.push('stock > 0');
  }

  const whereSql =
    conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  const rows = db
    .prepare(`SELECT * FROM products ${whereSql} ORDER BY id DESC`)
    .all(...params);
  res.json({ products: rows });
});

// 商品単体取得
app.get('/api/products/:id', (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    return res.status(400).json({ error: '不正な商品IDです' });
  }
  const product = db.prepare('SELECT * FROM products WHERE id = ?').get(id);
  if (!product) {
    return res.status(404).json({ error: '商品が見つかりません' });
  }
  res.json({ product });
});

// [管理画面] 商品作成
app.post('/api/products', basicAuth, (req, res) => {
  const {
    title,
    price,
    proper_price,
    category = 'カフェステッカー',
    tags = '',
    stock = 0,
    is_popular = 0,
    image_url = '',
    description = '',
  } = req.body;

  if (
    !title ||
    !String(title).trim() ||
    Number(price) < 0 ||
    Number.isNaN(Number(price))
  ) {
    return res
      .status(400)
      .json({ error: '商品名と有効な価格を入力してください' });
  }

  const normalizedTags = splitTags(tags).join(', ');
  const info = db
    .prepare(
      `
      INSERT INTO products (title, price, proper_price, category, tags, stock, is_popular, image_url, description)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `,
    )
    .run(
      String(title).trim(),
      Math.round(Number(price)),
      proper_price !== '' && proper_price !== null && proper_price !== undefined
        ? Math.round(Number(proper_price))
        : null,
      String(category || 'カフェステッカー').trim(),
      normalizedTags,
      Math.max(0, Math.round(Number(stock) || 0)),
      is_popular ? 1 : 0,
      String(image_url || '').trim(),
      String(description || '').trim(),
    );

  const created = db
    .prepare('SELECT * FROM products WHERE id = ?')
    .get(info.lastInsertRowid);
  res.status(201).json({ product: created });
});

// [管理画面] 商品更新
app.put('/api/products/:id', basicAuth, (req, res) => {
  const id = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM products WHERE id = ?').get(id);
  if (!existing) {
    return res.status(404).json({ error: '商品が見つかりません' });
  }

  const {
    title = existing.title,
    price = existing.price,
    proper_price = existing.proper_price,
    category = existing.category,
    tags = existing.tags,
    stock = existing.stock,
    is_popular = existing.is_popular,
    image_url = existing.image_url,
    description = existing.description,
  } = req.body;

  const normalizedTags = splitTags(tags).join(', ');

  db.prepare(
    `
    UPDATE products
    SET title = ?, price = ?, proper_price = ?, category = ?, tags = ?, stock = ?, is_popular = ?, image_url = ?, description = ?
    WHERE id = ?
  `,
  ).run(
    String(title).trim(),
    Math.max(0, Math.round(Number(price))),
    proper_price !== '' && proper_price !== null && proper_price !== undefined
      ? Math.round(Number(proper_price))
      : null,
    String(category).trim(),
    normalizedTags,
    Math.max(0, Math.round(Number(stock) || 0)),
    is_popular ? 1 : 0,
    String(image_url).trim(),
    String(description).trim(),
    id,
  );

  const updated = db.prepare('SELECT * FROM products WHERE id = ?').get(id);
  res.json({ product: updated });
});

// [管理画面] 商品削除
app.delete('/api/products/:id', basicAuth, (req, res) => {
  const id = Number(req.params.id);
  const result = db.prepare('DELETE FROM products WHERE id = ?').run(id);
  if (result.changes === 0) {
    return res.status(404).json({ error: '商品が見つかりません' });
  }
  res.json({ ok: true });
});

// [管理画面] カテゴリ・タグ一覧取得（集計）
app.get('/api/taxonomies', basicAuth, (req, res) => {
  const rows = db.prepare('SELECT category, tags FROM products').all();
  const catMap = new Map();
  const tagMap = new Map();

  for (const row of rows) {
    const cat = String(row.category || '').trim();
    if (cat) catMap.set(cat, (catMap.get(cat) || 0) + 1);

    for (const tag of splitTags(row.tags)) {
      tagMap.set(tag, (tagMap.get(tag) || 0) + 1);
    }
  }

  const categories = [...catMap.entries()]
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => a.name.localeCompare(b.name, 'ja'));

  const tags = [...tagMap.entries()]
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'ja'));

  res.json({ categories, tags });
});

// [管理画面] カテゴリ名称変更・一括削除
app.patch('/api/taxonomies/categories', basicAuth, (req, res) => {
  const action = String(req.body?.action || 'rename');
  const fromName = String(req.body?.from || '').trim();
  const toName = String(req.body?.to || '未分類').trim();

  if (!fromName) {
    return res.status(400).json({ error: '対象カテゴリを指定してください' });
  }
  if (action === 'rename' && !toName) {
    return res
      .status(400)
      .json({ error: '新しいカテゴリ名を入力してください' });
  }

  const targetCategory = action === 'delete' ? '未分類' : toName;
  const tx = db.transaction(() => {
    const info = db
      .prepare('UPDATE products SET category = ? WHERE category = ?')
      .run(targetCategory, fromName);
    return info.changes;
  });

  const updatedCount = tx();
  res.json({ ok: true, updatedCount, category: targetCategory });
});

// [管理画面] タグ名称変更・一括削除
app.patch('/api/taxonomies/tags', basicAuth, (req, res) => {
  const action = String(req.body?.action || 'rename');
  const fromTag = String(req.body?.from || '').trim();
  const toTag = String(req.body?.to || '').trim();

  if (!fromTag) {
    return res.status(400).json({ error: '対象タグを指定してください' });
  }
  if (action === 'rename' && !toTag) {
    return res.status(400).json({ error: '新しいタグ名を入力してください' });
  }

  const tx = db.transaction(() => {
    const rows = db.prepare('SELECT id, tags FROM products').all();
    const updateStmt = db.prepare('UPDATE products SET tags = ? WHERE id = ?');
    let updatedCount = 0;

    for (const row of rows) {
      const currentTags = splitTags(row.tags);
      if (!currentTags.includes(fromTag)) continue;

      const nextTags = [];
      for (const t of currentTags) {
        if (t === fromTag) {
          if (action === 'rename' && !nextTags.includes(toTag)) {
            nextTags.push(toTag);
          }
        } else if (!nextTags.includes(t)) {
          nextTags.push(t);
        }
      }

      updateStmt.run(nextTags.join(', '), row.id);
      updatedCount += 1;
    }
    return updatedCount;
  });

  const updatedCount = tx();
  res.json({ ok: true, updatedCount });
});

// お知らせ一覧取得
app.get('/api/notices', (req, res) => {
  const notices = db.prepare('SELECT * FROM notices ORDER BY id DESC').all();
  res.json({ notices });
});

// [管理画面] お知らせ追加
app.post('/api/notices', basicAuth, (req, res) => {
  const { published_date, title, body, is_important = 0 } = req.body;
  if (!title || !String(title).trim() || !body || !String(body).trim()) {
    return res.status(400).json({ error: '件名と本文を入力してください' });
  }
  const dateStr =
    published_date && String(published_date).trim()
      ? String(published_date).trim()
      : new Date().toISOString().slice(0, 10).replace(/-/g, '.');

  const info = db
    .prepare(
      'INSERT INTO notices (published_date, title, body, is_important) VALUES (?, ?, ?, ?)',
    )
    .run(
      dateStr,
      String(title).trim(),
      String(body).trim(),
      is_important ? 1 : 0,
    );

  const notice = db
    .prepare('SELECT * FROM notices WHERE id = ?')
    .get(info.lastInsertRowid);
  res.status(201).json({ notice });
});

// [管理画面] お知らせ削除
app.delete('/api/notices/:id', basicAuth, (req, res) => {
  const id = Number(req.params.id);
  db.prepare('DELETE FROM notices WHERE id = ?').run(id);
  res.json({ ok: true });
});

// 注文作成
app.post('/api/orders', async (req, res) => {
  const {
    customer_name,
    customer_email,
    customer_phone = '',
    customer_address,
    payment_method,
    items,
  } = req.body;

  if (
    !customer_name ||
    !customer_email ||
    !customer_address ||
    !Array.isArray(items) ||
    items.length === 0
  ) {
    return res
      .status(400)
      .json({
        error: 'お名前・メールアドレス・お届け先・カート商品を確認してください',
      });
  }

  try {
    let totalAmount = 0;
    const normalizedItems = [];

    for (const item of items) {
      const productId = Number(item.productId);
      const qty = Math.max(1, Math.round(Number(item.qty) || 1));
      const prod = db
        .prepare('SELECT * FROM products WHERE id = ?')
        .get(productId);

      if (!prod) {
        return res
          .status(400)
          .json({ error: `商品ID ${productId} が見つかりません` });
      }
      if (Number(prod.stock) < qty) {
        return res
          .status(400)
          .json({
            error: `「${prod.title}」の在庫が不足しています（残り${prod.stock}点）`,
          });
      }

      totalAmount += Number(prod.price) * qty;
      normalizedItems.push({
        productId: prod.id,
        title: prod.title,
        price: Number(prod.price),
        qty,
      });
    }

    const orderNumber = generateUniqueOrderNumber();
    const info = db
      .prepare(
        `
        INSERT INTO orders (
          order_number, customer_name, customer_email, customer_phone, customer_address,
          payment_method, total_amount, items_json, status, stock_deducted
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, '支払い待ち', 0)
      `,
      )
      .run(
        orderNumber,
        String(customer_name).trim(),
        String(customer_email).trim(),
        String(customer_phone || '').trim(),
        String(customer_address).trim(),
        String(payment_method || 'クレジットカード').trim(),
        totalAmount,
        JSON.stringify(normalizedItems),
      );

    const orderId = Number(info.lastInsertRowid);
    const baseUrl = getBaseUrl(req);
    const session = await createStripeCheckoutSession({
      orderId,
      orderNumber,
      items: normalizedItems,
      customerEmail: customer_email,
      baseUrl,
    });

    db.prepare('UPDATE orders SET stripe_session_id = ? WHERE id = ?').run(
      session.id,
      orderId,
    );

    res.status(201).json({
      order: {
        id: orderId,
        orderNumber,
        totalAmount,
        items: normalizedItems,
        status: '支払い待ち',
      },
      checkoutUrl: session.url,
    });
  } catch (err) {
    res.status(400).json({ error: err.message || '注文処理に失敗しました' });
  }
});

// Stripe 決済完了確認
app.post('/api/orders/confirm-checkout', async (req, res) => {
  const orderId = Number(req.body?.order_id);
  const sessionId = String(req.body?.session_id || '').trim();

  if (!Number.isInteger(orderId) || orderId <= 0 || !sessionId) {
    return res
      .status(400)
      .json({ error: '注文情報または決済セッションが不足しています' });
  }

  try {
    const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId);
    if (!order) {
      return res.status(404).json({ error: '注文が見つかりません' });
    }

    if (Number(order.stock_deducted) === 1) {
      return res.json({
        ok: true,
        paid: true,
        orderId,
        orderNumber: order.order_number,
      });
    }

    const session = await fetchStripeCheckoutSession(sessionId);
    if (session.payment_status !== 'paid') {
      return res.status(409).json({
        error: '決済が完了していないため在庫は減算されていません',
        paid: false,
      });
    }

    const result = finalizePaidOrderTx(orderId, session.id);
    return res.json({ ok: true, paid: true, ...result });
  } catch (err) {
    return res
      .status(400)
      .json({ error: err.message || '決済完了の確認に失敗しました' });
  }
});

// [管理画面] 注文一覧取得
app.get('/api/orders', basicAuth, (req, res) => {
  const { status = '', q = '', sort = 'newest' } = req.query;
  const conditions = [];
  const params = [];

  if (status && status !== 'all' && status !== 'すべて') {
    conditions.push('status = ?');
    params.push(String(status).trim());
  }

  if (q && String(q).trim()) {
    const like = `%${String(q).trim()}%`;
    conditions.push(`(
      order_number LIKE ?
      OR CAST(id AS TEXT) LIKE ?
      OR customer_name LIKE ?
      OR customer_phone LIKE ?
      OR customer_email LIKE ?
      OR items_json LIKE ?
    )`);
    params.push(like, like, like, like, like, like);
  }

  const orderBySql =
    sort === 'oldest'
      ? 'ORDER BY datetime(created_at) ASC, id ASC'
      : sort === 'priority'
        ? `ORDER BY CASE WHEN status IN ('発送済', 'キャンセル') THEN 1 ELSE 0 END ASC, datetime(created_at) ASC, id ASC`
        : 'ORDER BY datetime(created_at) DESC, id DESC';

  const whereSql =
    conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  const orders = db
    .prepare(`SELECT * FROM orders ${whereSql} ${orderBySql}`)
    .all(...params)
    .map((row) => ({
      ...row,
      order_number: row.order_number || `CH-${String(row.id).padStart(6, '0')}`,
      customer_phone: row.customer_phone || '',
      items: JSON.parse(row.items_json || '[]'),
    }));

  res.json({ orders });
});

// [管理画面] 注文ステータス更新
app.patch('/api/orders/:id', basicAuth, (req, res) => {
  const id = Number(req.params.id);
  const { status } = req.body;
  if (!status) {
    return res.status(400).json({ error: 'ステータスを指定してください' });
  }
  db.prepare('UPDATE orders SET status = ? WHERE id = ?').run(
    String(status),
    id,
  );
  res.json({ ok: true });
});

app.get('/admin', basicAuth, (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'admin.html'));
});

app.get('/design', basicAuth, (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'design.html'));
});

app.listen(PORT, () => {
  console.log(`ちゃなすとあ サーバー起動中: http://localhost:${PORT}`);
  console.log(`ショップ管理画面: http://localhost:${PORT}/admin`);
});
