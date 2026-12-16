const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const https = require('https');
const express = require('express');
const db = require('./db');

const app = express();
const PORT = process.env.PORT || 3000;

const ADMIN_USER = process.env.ADMIN_USER || 'admin';
const ADMIN_PASS = process.env.ADMIN_PASS || 'change-me-local';
const STRIPE_SECRET_KEY = String(process.env.STRIPE_SECRET_KEY || '').trim();

const uploadsDir = path.join(__dirname, 'public', 'uploads');
if (!fs.existsSync(uploadsDir)) {
  fs.mkdirSync(uploadsDir, { recursive: true });
}

app.use(express.json({ limit: '15mb' }));
app.use(express.static(path.join(__dirname, 'public')));

function timingSafeEqualStr(a, b) {
  const bufA = Buffer.from(String(a ?? ''), 'utf8');
  const bufB = Buffer.from(String(b ?? ''), 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function requireAdminAuth(req, res, next) {
  const authHeader = req.headers.authorization || '';
  if (!authHeader.startsWith('Basic ')) {
    res.set(
      'WWW-Authenticate',
      'Basic realm="Chana Store Admin", charset="UTF-8"',
    );
    return res.status(401).json({ error: '認証が必要です' });
  }

  let decoded = '';
  try {
    decoded = Buffer.from(authHeader.slice(6), 'base64').toString('utf8');
  } catch (err) {
    res.set(
      'WWW-Authenticate',
      'Basic realm="Chana Store Admin", charset="UTF-8"',
    );
    return res.status(401).json({ error: '認証情報が不正です' });
  }

  const colonIndex = decoded.indexOf(':');
  if (colonIndex === -1) {
    res.set(
      'WWW-Authenticate',
      'Basic realm="Chana Store Admin", charset="UTF-8"',
    );
    return res.status(401).json({ error: '認証情報が不正です' });
  }

  const user = decoded.slice(0, colonIndex);
  const pass = decoded.slice(colonIndex + 1);

  if (
    !timingSafeEqualStr(user, ADMIN_USER) ||
    !timingSafeEqualStr(pass, ADMIN_PASS)
  ) {
    res.set(
      'WWW-Authenticate',
      'Basic realm="Chana Store Admin", charset="UTF-8"',
    );
    return res
      .status(401)
      .json({ error: 'ユーザー名またはパスワードが正しくありません' });
  }

  return next();
}

function getBaseUrl(req) {
  if (process.env.APP_URL && String(process.env.APP_URL).trim()) {
    return String(process.env.APP_URL).trim().replace(/\/+$/, '');
  }
  const proto = req.headers['x-forwarded-proto'] || req.protocol || 'http';
  const host = req.get('host') || `localhost:${PORT}`;
  return `${proto}://${host}`;
}

function createStripeCheckoutSession({
  secretKey,
  orderId,
  customerEmail,
  items,
  successUrl,
  cancelUrl,
}) {
  return new Promise((resolve, reject) => {
    const params = new URLSearchParams();
    params.append('mode', 'payment');
    params.append('success_url', successUrl);
    params.append('cancel_url', cancelUrl);
    params.append('client_reference_id', String(orderId));
    if (customerEmail) {
      params.append('customer_email', String(customerEmail).trim());
    }

    items.forEach((item, idx) => {
      params.append(`line_items[${idx}][price_data][currency]`, 'jpy');
      params.append(
        `line_items[${idx}][price_data][product_data][name]`,
        String(item.title),
      );
      params.append(
        `line_items[${idx}][price_data][unit_amount]`,
        String(Math.round(Number(item.price))),
      );
      params.append(
        `line_items[${idx}][quantity]`,
        String(Math.round(Number(item.qty))),
      );
    });

    const payload = params.toString();

    const stripeReq = https.request(
      {
        hostname: 'api.stripe.com',
        path: '/v1/checkout/sessions',
        method: 'POST',
        headers: {
          Authorization: `Bearer ${secretKey}`,
          'Content-Type': 'application/x-www-form-urlencoded',
          'Content-Length': Buffer.byteLength(payload),
        },
      },
      (stripeRes) => {
        let raw = '';
        stripeRes.on('data', (chunk) => {
          raw += chunk;
        });
        stripeRes.on('end', () => {
          let parsed = null;
          try {
            parsed = JSON.parse(raw);
          } catch (_) {
            return reject(new Error('Stripe応答の解析に失敗しました'));
          }
          if (
            stripeRes.statusCode < 200 ||
            stripeRes.statusCode >= 300 ||
            !parsed.url
          ) {
            const msg =
              (parsed && parsed.error && parsed.error.message) ||
              'Stripe決済セッションの作成に失敗しました';
            return reject(new Error(msg));
          }
          return resolve(parsed);
        });
      },
    );

    stripeReq.on('error', (err) => {
      reject(new Error(`Stripe通信エラー: ${err.message}`));
    });

    stripeReq.write(payload);
    stripeReq.end();
  });
}

// 画像アップロードAPI（public/uploads/ に保存・管理画面用）
app.post('/api/upload', requireAdminAuth, (req, res) => {
  const { filename = 'image.png', dataUrl = '' } = req.body || {};
  const match = String(dataUrl).match(
    /^data:(image\/(?:png|jpeg|jpg|webp|gif));base64,(.+)$/i,
  );
  if (!match) {
    return res.status(400).json({
      error: 'PNG / JPG / WEBP / GIF の画像ファイルを選択してください',
    });
  }

  const mime = match[1].toLowerCase();
  const base64Data = match[2];
  const extMap = {
    'image/png': '.png',
    'image/jpeg': '.jpg',
    'image/jpg': '.jpg',
    'image/webp': '.webp',
    'image/gif': '.gif',
  };
  const ext = extMap[mime] || path.extname(filename) || '.png';
  const safeName = `${Date.now()}-${crypto.randomBytes(4).toString('hex')}${ext}`;
  const filePath = path.join(uploadsDir, safeName);

  try {
    fs.writeFileSync(filePath, Buffer.from(base64Data, 'base64'));
    res.status(201).json({ url: `/uploads/${safeName}` });
  } catch (err) {
    res.status(500).json({ error: '画像の保存に失敗しました' });
  }
});

// サイトデザイン設定取得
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

// [デザイン管理画面] サイトデザイン設定更新
app.put('/api/settings', requireAdminAuth, (req, res) => {
  const allowedKeys = [
    'logo_url',
    'header_image_url',
    'banner_url',
    'banner_text',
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

  const upsert = db.prepare(`
    INSERT INTO site_settings (setting_key, setting_value)
    VALUES (?, ?)
    ON CONFLICT(setting_key) DO UPDATE SET setting_value = excluded.setting_value
  `);

  const body = req.body || {};
  for (const key of allowedKeys) {
    if (Object.prototype.hasOwnProperty.call(body, key)) {
      upsert.run(key, String(body[key] ?? '').trim());
    }
  }

  const rows = db
    .prepare('SELECT setting_key, setting_value FROM site_settings')
    .all();
  const settings = {};
  for (const row of rows) {
    settings[row.setting_key] = row.setting_value;
  }
  res.json({ settings });
});

// 商品一覧取得（検索・カテゴリ・タグ・人気・在庫フィルタ対応）
app.get('/api/products', (req, res) => {
  const {
    q = '',
    category = '',
    tag = '',
    popular = '',
    inStock = '',
  } = req.query;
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
  if (tag.trim()) {
    conditions.push('tags LIKE ?');
    params.push(`%${tag.trim()}%`);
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

// [ショップ運営管理画面] 商品作成
app.post('/api/products', requireAdminAuth, (req, res) => {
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
      String(tags || '').trim(),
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

// [ショップ運営管理画面] 商品更新
app.put('/api/products/:id', requireAdminAuth, (req, res) => {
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
    String(tags || '').trim(),
    Math.max(0, Math.round(Number(stock) || 0)),
    is_popular ? 1 : 0,
    String(image_url).trim(),
    String(description).trim(),
    id,
  );

  const updated = db.prepare('SELECT * FROM products WHERE id = ?').get(id);
  res.json({ product: updated });
});

// [ショップ運営管理画面] 商品削除
app.delete('/api/products/:id', requireAdminAuth, (req, res) => {
  const id = Number(req.params.id);
  const result = db.prepare('DELETE FROM products WHERE id = ?').run(id);
  if (result.changes === 0) {
    return res.status(404).json({ error: '商品が見つかりません' });
  }
  res.json({ ok: true });
});

// お知らせ一覧取得
app.get('/api/notices', (req, res) => {
  const notices = db.prepare('SELECT * FROM notices ORDER BY id DESC').all();
  res.json({ notices });
});

// [ショップ運営管理画面] お知らせ追加
app.post('/api/notices', requireAdminAuth, (req, res) => {
  const { published_date, title, body, is_important = 0 } = req.body;
  if (!title || !String(title).trim() || !body || !String(body).trim()) {
    return res.status(400).json({ error: '件名と本文を入力してください' });
  }
  const dateStr =
    published_date && String(published_date).trim()
      ? String(published_date).trim()
      : new Date().toISOString().slice(0, 10).replace(/-/g, '.');

  const importantFlag = is_important ? 1 : 0;
  const info = db
    .prepare(
      'INSERT INTO notices (published_date, title, body, is_important) VALUES (?, ?, ?, ?)',
    )
    .run(dateStr, String(title).trim(), String(body).trim(), importantFlag);

  const notice = db
    .prepare('SELECT * FROM notices WHERE id = ?')
    .get(info.lastInsertRowid);
  res.status(201).json({ notice });
});

// [ショップ運営管理画面] お知らせ削除
app.delete('/api/notices/:id', requireAdminAuth, (req, res) => {
  const id = Number(req.params.id);
  db.prepare('DELETE FROM notices WHERE id = ?').run(id);
  res.json({ ok: true });
});

// 注文作成 ＋ Stripe Checkout セッション発行
app.post('/api/orders', async (req, res) => {
  const {
    customer_name,
    customer_email,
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
    return res.status(400).json({
      error: 'お名前・メールアドレス・お届け先・カート商品を確認してください',
    });
  }

  let orderResult;
  try {
    const createOrderTx = db.transaction((cartItems) => {
      let totalAmount = 0;
      const normalizedItems = [];

      for (const item of cartItems) {
        const productId = Number(item.productId);
        const qty = Math.max(1, Math.round(Number(item.qty) || 1));
        const prod = db
          .prepare('SELECT * FROM products WHERE id = ?')
          .get(productId);

        if (!prod) {
          throw new Error(`商品ID ${productId} が見つかりません`);
        }
        if (prod.stock < qty) {
          throw new Error(
            `「${prod.title}」の在庫が不足しています（残り${prod.stock}点）`,
          );
        }

        db.prepare('UPDATE products SET stock = stock - ? WHERE id = ?').run(
          qty,
          productId,
        );

        totalAmount += prod.price * qty;
        normalizedItems.push({
          productId: prod.id,
          title: prod.title,
          price: prod.price,
          qty,
        });
      }

      if (totalAmount < 50) {
        throw new Error('合計金額が50円未満のため決済を完了できません');
      }

      const info = db
        .prepare(
          `
          INSERT INTO orders (customer_name, customer_email, customer_address, payment_method, total_amount, items_json, status)
          VALUES (?, ?, ?, ?, ?, ?, '新規注文')
        `,
        )
        .run(
          String(customer_name).trim(),
          String(customer_email).trim(),
          String(customer_address).trim(),
          String(payment_method || 'クレジットカード').trim(),
          totalAmount,
          JSON.stringify(normalizedItems),
        );

      return { id: info.lastInsertRowid, totalAmount, items: normalizedItems };
    });

    orderResult = createOrderTx(items);
  } catch (err) {
    return res
      .status(400)
      .json({ error: err.message || '注文処理に失敗しました' });
  }

  if (!STRIPE_SECRET_KEY) {
    return res.status(201).json({ order: orderResult, checkoutUrl: null });
  }

  try {
    const baseUrl = getBaseUrl(req);
    const session = await createStripeCheckoutSession({
      secretKey: STRIPE_SECRET_KEY,
      orderId: orderResult.id,
      customerEmail: customer_email,
      items: orderResult.items,
      successUrl: `${baseUrl}/?checkout=success&order_id=${orderResult.id}#sec-cart-page`,
      cancelUrl: `${baseUrl}/?checkout=cancel&order_id=${orderResult.id}#sec-cart-page`,
    });

    return res.status(201).json({
      order: orderResult,
      checkoutUrl: session.url,
    });
  } catch (err) {
    return res.status(502).json({
      error: err.message || 'Stripe決済画面への遷移準備に失敗しました',
    });
  }
});

// [ショップ運営管理画面] 注文一覧取得
app.get('/api/orders', requireAdminAuth, (req, res) => {
  const orders = db
    .prepare('SELECT * FROM orders ORDER BY id DESC')
    .all()
    .map((row) => ({
      ...row,
      items: JSON.parse(row.items_json || '[]'),
    }));
  res.json({ orders });
});

// [ショップ運営管理画面] 注文ステータス更新
app.patch('/api/orders/:id', requireAdminAuth, (req, res) => {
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

// ショップ運営管理画面ルーティング
app.get('/admin', requireAdminAuth, (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'admin.html'));
});

// ショップデザイン管理画面ルーティング
app.get('/design', requireAdminAuth, (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'design.html'));
});

app.listen(PORT, () => {
  console.log(`ちゃなすとあ サーバー起動中: http://localhost:${PORT}`);
  console.log(`ショップ運営管理画面: http://localhost:${PORT}/admin`);
  console.log(`ショップデザイン管理画面: http://localhost:${PORT}/design`);
});
