const path = require('path');
const crypto = require('crypto');
const express = require('express');
const { query, withTransaction } = require('./db');
const { uploadDataUrlToSupabase } = require('./storage');

const app = express();
const PORT = process.env.PORT || 3000;

const ADMIN_USER = process.env.ADMIN_USER || 'admin';
const ADMIN_PASS = process.env.ADMIN_PASS || 'change-me';
const STRIPE_SECRET_KEY = process.env.STRIPE_SECRET_KEY || '';
const STRIPE_WEBHOOK_SECRET = process.env.STRIPE_WEBHOOK_SECRET || '';
const APP_URL = (process.env.APP_URL || '').replace(/\/+$/, '');

function verifyStripeWebhookSignature(rawBodyBuf, sigHeader, secret) {
  if (!sigHeader || !secret) return false;
  const parts = Object.fromEntries(
    String(sigHeader)
      .split(',')
      .map((kv) => kv.split('='))
      .filter((pair) => pair.length === 2),
  );
  const timestamp = parts.t;
  const v1 = parts.v1;
  if (!timestamp || !v1) return false;

  const signedPayload = `${timestamp}.${rawBodyBuf.toString('utf8')}`;
  const expected = crypto
    .createHmac('sha256', secret)
    .update(signedPayload)
    .digest('hex');

  return (
    expected.length === v1.length &&
    crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(v1))
  );
}

// Stripe Webhook（生ボディ検証が必要なため json パーサより前に登録）
async function handleStripeWebhook(req, res) {
  if (!STRIPE_WEBHOOK_SECRET) {
    return res.status(500).send('STRIPE_WEBHOOK_SECRET is not configured');
  }
  const sigHeader = req.headers['stripe-signature'];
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
          await finalizePaidOrderTx(orderId, session.id || '');
        }
      }
    }
    return res.json({ received: true });
  } catch (err) {
    console.error('Webhook processing error:', err);
    return res.status(500).send('Webhook handler error');
  }
}

app.post(
  '/api/stripe/webhook',
  express.raw({ type: 'application/json' }),
  handleStripeWebhook,
);
app.post(
  '/api/webhooks/stripe',
  express.raw({ type: 'application/json' }),
  handleStripeWebhook,
);

app.use(express.json({ limit: '10mb' }));
app.use(express.static(path.join(__dirname, 'public')));

function basicAuth(req, res, next) {
  const authHeader = req.headers.authorization || '';
  if (!authHeader.startsWith('Basic ')) {
    res.set('WWW-Authenticate', 'Basic realm="Admin Area"');
    return res.status(401).json({ error: '認証が必要です' });
  }
  const decoded = Buffer.from(authHeader.slice(6), 'base64').toString('utf8');
  const idx = decoded.indexOf(':');
  const user = idx >= 0 ? decoded.slice(0, idx) : '';
  const pass = idx >= 0 ? decoded.slice(idx + 1) : '';
  if (user !== ADMIN_USER || pass !== ADMIN_PASS) {
    res.set('WWW-Authenticate', 'Basic realm="Admin Area"');
    return res.status(401).json({ error: '認証情報が正しくありません' });
  }
  return next();
}

function splitTags(rawTags) {
  return [
    ...new Set(
      String(rawTags || '')
        .split(/[,、#\s]+/)
        .map((t) => t.trim())
        .filter(Boolean),
    ),
  ];
}

function normalizeProductOptions(raw) {
  let list = raw;
  if (typeof raw === 'string') {
    try {
      list = JSON.parse(raw || '[]');
    } catch (_) {
      list = [];
    }
  }
  if (!Array.isArray(list)) return [];

  const seen = new Set();
  const normalized = [];
  for (const opt of list) {
    if (!opt || typeof opt !== 'object') continue;
    const label = String(opt.label ?? opt.name ?? '').trim();
    if (!label || seen.has(label)) continue;
    const rawDelta = Number(opt.price_delta ?? opt.priceDelta ?? 0);
    const priceDelta = Number.isFinite(rawDelta)
      ? Math.max(0, Math.round(rawDelta))
      : 0;
    seen.add(label);
    normalized.push({ label, price_delta: priceDelta });
  }
  return normalized;
}

function formatProductRow(row) {
  if (!row) return row;
  return {
    ...row,
    options: normalizeProductOptions(row.options_json),
  };
}

function getBaseUrl(req) {
  if (APP_URL) return APP_URL;
  const proto = req.headers['x-forwarded-proto'] || req.protocol || 'http';
  const host = req.headers['x-forwarded-host'] || req.get('host');
  return `${proto}://${host}`;
}

async function generateUniqueOrderNumber(client) {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  for (let attempt = 0; attempt < 30; attempt++) {
    const bytes = crypto.randomBytes(8);
    let code = 'CH-';
    for (let i = 0; i < bytes.length; i++) {
      code += alphabet[bytes[i] % alphabet.length];
    }
    const exists = await client.query(
      'SELECT 1 FROM orders WHERE order_number = $1 LIMIT 1',
      [code],
    );
    if (exists.rowCount === 0) return code;
  }
  return `CH-${Date.now().toString(36).toUpperCase()}-${crypto
    .randomBytes(2)
    .toString('hex')
    .toUpperCase()}`;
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
      headers: { Authorization: `Bearer ${STRIPE_SECRET_KEY}` },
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

async function finalizePaidOrderTx(orderId, stripeSessionId) {
  return withTransaction(async (client) => {
    const orderRes = await client.query(
      'SELECT * FROM orders WHERE id = $1 FOR UPDATE',
      [orderId],
    );
    const order = orderRes.rows[0];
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
      const prodRes = await client.query(
        'SELECT id, title, stock FROM products WHERE id = $1 FOR UPDATE',
        [productId],
      );
      const prod = prodRes.rows[0];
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
      await client.query(
        'UPDATE products SET stock = stock - $1 WHERE id = $2',
        [qty, productId],
      );
    }

    await client.query(
      `
      UPDATE orders
      SET status = '新規注文',
          stock_deducted = 1,
          stripe_session_id = CASE WHEN $1 <> '' THEN $1 ELSE stripe_session_id END
      WHERE id = $2
      `,
      [stripeSessionId || '', orderId],
    );

    return {
      alreadyFinalized: false,
      orderId: order.id,
      orderNumber: order.order_number,
      status: '新規注文',
    };
  });
}

// 設定取得
app.get('/api/settings', async (_req, res) => {
  try {
    const result = await query(
      'SELECT setting_key, setting_value FROM site_settings',
    );
    const settings = {};
    for (const row of result.rows) {
      settings[row.setting_key] = row.setting_value;
    }
    res.json({ settings });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: '設定の取得に失敗しました' });
  }
});

// [管理画面/デザイン画面] 設定保存
app.put('/api/settings', basicAuth, async (req, res) => {
  try {
    const raw =
      req.body?.settings && typeof req.body.settings === 'object'
        ? req.body.settings
        : req.body || {};
    const entries = Object.entries(raw);

    await withTransaction(async (client) => {
      for (const [key, value] of entries) {
        if (!key || key === 'settings') continue;
        const normalizedValue =
          value === null || value === undefined
            ? ''
            : typeof value === 'object'
              ? JSON.stringify(value)
              : String(value);
        await client.query(
          `
          INSERT INTO site_settings (setting_key, setting_value)
          VALUES ($1, $2)
          ON CONFLICT (setting_key)
          DO UPDATE SET setting_value = EXCLUDED.setting_value
          `,
          [String(key), normalizedValue],
        );
      }
    });
    res.json({ ok: true });
  } catch (err) {
    console.error('PUT /api/settings error:', err);
    res.status(500).json({
      error: '設定の保存に失敗しました',
    });
  }
});

// [管理画面/デザイン画面] 画像アップロード（Supabase Storage）
app.post('/api/upload', basicAuth, async (req, res) => {
  try {
    const { filename, dataUrl } = req.body || {};
    const url = await uploadDataUrlToSupabase(filename, dataUrl);
    res.json({ url });
  } catch (err) {
    console.error(err);
    res
      .status(400)
      .json({ error: err.message || 'アップロードに失敗しました' });
  }
});

// 商品一覧取得
app.get('/api/products', async (req, res) => {
  try {
    const { q = '', category = '', popular = '', inStock = '' } = req.query;
    const conditions = [];
    const params = [];

    if (String(q).trim()) {
      params.push(`%${String(q).trim()}%`);
      const idx = params.length;
      conditions.push(
        `(title ILIKE $${idx} OR description ILIKE $${idx} OR category ILIKE $${idx} OR tags ILIKE $${idx})`,
      );
    }
    if (String(category).trim()) {
      params.push(String(category).trim());
      conditions.push(`category = $${params.length}`);
    }
    if (popular === '1' || popular === 'true') {
      conditions.push('is_popular = 1');
    }
    if (inStock === '1' || inStock === 'true') {
      conditions.push('stock > 0');
    }

    const whereSql = conditions.length
      ? `WHERE ${conditions.join(' AND ')}`
      : '';
    const result = await query(
      `SELECT * FROM products ${whereSql} ORDER BY id DESC`,
      params,
    );
    res.json({ products: result.rows.map(formatProductRow) });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: '商品の取得に失敗しました' });
  }
});

// [管理画面] 商品登録
app.post('/api/products', basicAuth, async (req, res) => {
  try {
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
      options,
      options_json,
    } = req.body || {};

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

    const normalizedProperPrice =
      proper_price === '' || proper_price === null || proper_price === undefined
        ? null
        : Math.round(Number(proper_price));
    const normalizedOptions = normalizeProductOptions(options ?? options_json);

    const result = await query(
      `
      INSERT INTO products
        (title, price, proper_price, category, tags, stock, is_popular, image_url, description, options_json)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb)
      RETURNING *
      `,
      [
        String(title).trim(),
        Math.round(Number(price)),
        normalizedProperPrice,
        String(category || 'カフェステッカー').trim(),
        splitTags(tags).join(', '),
        Math.max(0, Math.round(Number(stock) || 0)),
        is_popular ? 1 : 0,
        String(image_url || '').trim(),
        String(description || '').trim(),
        JSON.stringify(normalizedOptions),
      ],
    );
    res.status(201).json({ product: formatProductRow(result.rows[0]) });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: '商品の登録に失敗しました' });
  }
});

// [管理画面] 商品更新
app.put('/api/products/:id', basicAuth, async (req, res) => {
  try {
    const id = Number(req.params.id);
    const existingRes = await query('SELECT * FROM products WHERE id = $1', [
      id,
    ]);
    const existing = existingRes.rows[0];
    if (!existing) {
      return res.status(404).json({ error: '商品が見つかりません' });
    }

    const b = req.body || {};
    const title = b.title ?? existing.title;
    const price = b.price ?? existing.price;
    const properPriceRaw =
      b.proper_price !== undefined ? b.proper_price : existing.proper_price;
    const properPrice =
      properPriceRaw === '' ||
      properPriceRaw === null ||
      properPriceRaw === undefined
        ? null
        : Math.round(Number(properPriceRaw));
    const category = b.category ?? existing.category;
    const tags = b.tags ?? existing.tags;
    const stock = b.stock ?? existing.stock;
    const isPopular =
      b.is_popular !== undefined ? b.is_popular : existing.is_popular;
    const imageUrl = b.image_url ?? existing.image_url;
    const description = b.description ?? existing.description;
    const normalizedOptions =
      b.options !== undefined || b.options_json !== undefined
        ? normalizeProductOptions(b.options ?? b.options_json)
        : normalizeProductOptions(existing.options_json);

    const result = await query(
      `
      UPDATE products
      SET title = $1,
          price = $2,
          proper_price = $3,
          category = $4,
          tags = $5,
          stock = $6,
          is_popular = $7,
          image_url = $8,
          description = $9,
          options_json = $10::jsonb
      WHERE id = $11
      RETURNING *
      `,
      [
        String(title).trim(),
        Math.max(0, Math.round(Number(price))),
        properPrice,
        String(category || '未分類').trim(),
        splitTags(tags).join(', '),
        Math.max(0, Math.round(Number(stock) || 0)),
        isPopular ? 1 : 0,
        String(imageUrl || '').trim(),
        String(description || '').trim(),
        JSON.stringify(normalizedOptions),
        id,
      ],
    );
    res.json({ product: formatProductRow(result.rows[0]) });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: '商品の更新に失敗しました' });
  }
});

// [管理画面] 商品削除
app.delete('/api/products/:id', basicAuth, async (req, res) => {
  try {
    const id = Number(req.params.id);
    const result = await query('DELETE FROM products WHERE id = $1', [id]);
    if (result.rowCount === 0) {
      return res.status(404).json({ error: '商品が見つかりません' });
    }
    res.json({ ok: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: '商品の削除に失敗しました' });
  }
});

// [管理画面] カテゴリ・タグ集計
app.get('/api/taxonomies', basicAuth, async (_req, res) => {
  try {
    const result = await query('SELECT category, tags FROM products');
    const catMap = new Map();
    const tagMap = new Map();
    for (const row of result.rows) {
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
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: '集計に失敗しました' });
  }
});

// [管理画面] カテゴリ名称変更・一括削除
app.patch('/api/taxonomies/categories', basicAuth, async (req, res) => {
  try {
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
    const updatedCount = await withTransaction(async (client) => {
      const r = await client.query(
        'UPDATE products SET category = $1 WHERE category = $2',
        [targetCategory, fromName],
      );
      return r.rowCount || 0;
    });
    res.json({ ok: true, updatedCount, category: targetCategory });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'カテゴリの更新に失敗しました' });
  }
});

// [管理画面] タグ名称変更・一括削除
app.patch('/api/taxonomies/tags', basicAuth, async (req, res) => {
  try {
    const action = String(req.body?.action || 'rename');
    const fromTag = String(req.body?.from || '').trim();
    const toTag = String(req.body?.to || '').trim();
    if (!fromTag) {
      return res.status(400).json({ error: '対象タグを指定してください' });
    }
    if (action === 'rename' && !toTag) {
      return res.status(400).json({ error: '新しいタグ名を入力してください' });
    }

    const updatedCount = await withTransaction(async (client) => {
      const resRows = await client.query('SELECT id, tags FROM products');
      let count = 0;
      for (const row of resRows.rows) {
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
        await client.query('UPDATE products SET tags = $1 WHERE id = $2', [
          nextTags.join(', '),
          row.id,
        ]);
        count += 1;
      }
      return count;
    });
    res.json({ ok: true, updatedCount });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'タグの更新に失敗しました' });
  }
});

// お知らせ一覧取得
app.get('/api/notices', async (_req, res) => {
  try {
    const result = await query('SELECT * FROM notices ORDER BY id DESC');
    res.json({ notices: result.rows });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'お知らせの取得に失敗しました' });
  }
});

// [管理画面] お知らせ登録
app.post('/api/notices', basicAuth, async (req, res) => {
  try {
    const { published_date, title, body, is_important = 0 } = req.body || {};
    if (!title || !String(title).trim() || !body || !String(body).trim()) {
      return res.status(400).json({ error: '件名と本文を入力してください' });
    }
    const dateStr =
      published_date && String(published_date).trim()
        ? String(published_date).trim()
        : new Date().toISOString().slice(0, 10).replace(/-/g, '.');

    const result = await query(
      `
      INSERT INTO notices (published_date, title, body, is_important)
      VALUES ($1, $2, $3, $4)
      RETURNING *
      `,
      [
        dateStr,
        String(title).trim(),
        String(body).trim(),
        is_important ? 1 : 0,
      ],
    );
    res.status(201).json({ notice: result.rows[0] });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'お知らせの登録に失敗しました' });
  }
});

// [管理画面] お知らせ削除
app.delete('/api/notices/:id', basicAuth, async (req, res) => {
  try {
    const id = Number(req.params.id);
    const result = await query('DELETE FROM notices WHERE id = $1', [id]);
    if (result.rowCount === 0) {
      return res.status(404).json({ error: 'お知らせが見つかりません' });
    }
    res.json({ ok: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'お知らせの削除に失敗しました' });
  }
});

// 注文作成（Stripe Checkout 対応・必須オプション差額をサーバー再計算）
app.post('/api/orders', async (req, res) => {
  try {
    const {
      customer_name,
      customer_email,
      customer_phone = '',
      customer_address,
      payment_method = 'クレジットカード',
      items,
    } = req.body || {};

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

    const orderResult = await withTransaction(async (client) => {
      let totalAmount = 0;
      const normalizedItems = [];

      for (const item of items) {
        const productId = Number(item.productId);
        const qty = Math.max(1, Math.round(Number(item.qty) || 1));
        const prodRes = await client.query(
          'SELECT id, title, price, stock, options_json FROM products WHERE id = $1 FOR UPDATE',
          [productId],
        );
        const prod = prodRes.rows[0];
        if (!prod) {
          throw new Error(`商品ID ${productId} が見つかりません`);
        }
        if (Number(prod.stock) < qty) {
          throw new Error(
            `「${prod.title}」の在庫が不足しています（残り${prod.stock}点）`,
          );
        }

        const options = normalizeProductOptions(prod.options_json);
        const requestedLabel = String(item.optionLabel || '').trim();
        let priceDelta = 0;
        let optionLabel = '';

        if (options.length > 0) {
          const matched = options.find((o) => o.label === requestedLabel);
          if (!matched) {
            throw new Error(
              `「${prod.title}」の必須オプションを選択してください`,
            );
          }
          optionLabel = matched.label;
          priceDelta = matched.price_delta;
        }

        const unitPrice = Number(prod.price) + priceDelta;
        totalAmount += unitPrice * qty;
        normalizedItems.push({
          productId: prod.id,
          title: optionLabel ? `${prod.title}（${optionLabel}）` : prod.title,
          baseTitle: prod.title,
          optionLabel,
          priceDelta,
          price: unitPrice,
          qty,
        });
      }

      const orderNumber = await generateUniqueOrderNumber(client);
      const useStripe =
        Boolean(STRIPE_SECRET_KEY) && payment_method === 'クレジットカード';
      const initialStatus = useStripe ? '支払い待ち' : '新規注文';

      const insertRes = await client.query(
        `
        INSERT INTO orders (
          order_number, customer_name, customer_email, customer_phone, customer_address,
          payment_method, total_amount, items_json, status, stock_deducted
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 0)
        RETURNING *
        `,
        [
          orderNumber,
          String(customer_name).trim(),
          String(customer_email).trim(),
          String(customer_phone || '').trim(),
          String(customer_address).trim(),
          String(payment_method).trim(),
          totalAmount,
          JSON.stringify(normalizedItems),
          initialStatus,
        ],
      );

      return { order: insertRes.rows[0], normalizedItems, useStripe };
    });

    const { order, normalizedItems, useStripe } = orderResult;

    if (useStripe) {
      const baseUrl = getBaseUrl(req);
      const session = await createStripeCheckoutSession({
        orderId: order.id,
        orderNumber: order.order_number,
        items: normalizedItems,
        customerEmail: customer_email,
        baseUrl,
      });

      await query('UPDATE orders SET stripe_session_id = $1 WHERE id = $2', [
        session.id,
        order.id,
      ]);

      return res.status(201).json({
        order: {
          id: order.id,
          orderNumber: order.order_number,
          totalAmount: order.total_amount,
          items: normalizedItems,
          status: order.status,
        },
        checkoutUrl: session.url,
      });
    }

    await finalizePaidOrderTx(order.id, '');
    return res.status(201).json({
      order: {
        id: order.id,
        orderNumber: order.order_number,
        totalAmount: order.total_amount,
        items: normalizedItems,
        status: '新規注文',
      },
    });
  } catch (err) {
    console.error(err);
    res.status(400).json({ error: err.message || '注文の作成に失敗しました' });
  }
});

// Stripe 決済完了確認（リダイレクト復帰時の在庫減算フォールバック）
app.post('/api/orders/confirm-stripe', async (req, res) => {
  try {
    const orderId = Number(req.body?.orderId || 0);
    const sessionId = String(req.body?.sessionId || '').trim();
    if (!orderId || !sessionId) {
      return res.status(400).json({ error: '注文IDとセッションIDが必要です' });
    }

    const orderRes = await query('SELECT * FROM orders WHERE id = $1', [
      orderId,
    ]);
    const order = orderRes.rows[0];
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

    const result = await finalizePaidOrderTx(orderId, session.id);
    return res.json({ ok: true, paid: true, ...result });
  } catch (err) {
    return res
      .status(400)
      .json({ error: err.message || '決済完了の確認に失敗しました' });
  }
});

// [管理画面] 注文一覧取得（検索・フィルタ・並び順対応）
app.get('/api/orders', basicAuth, async (req, res) => {
  try {
    const { status = '', q = '', sort = 'newest' } = req.query;
    const conditions = [];
    const params = [];

    if (status && status !== 'all' && status !== 'すべて') {
      params.push(String(status).trim());
      conditions.push(`status = $${params.length}`);
    }
    if (q && String(q).trim()) {
      params.push(`%${String(q).trim()}%`);
      const idx = params.length;
      conditions.push(
        `(order_number ILIKE $${idx} OR CAST(id AS TEXT) ILIKE $${idx} OR customer_name ILIKE $${idx} OR customer_phone ILIKE $${idx} OR customer_email ILIKE $${idx} OR items_json ILIKE $${idx})`,
      );
    }

    const orderBySql =
      sort === 'oldest'
        ? 'ORDER BY created_at ASC, id ASC'
        : sort === 'priority'
          ? "ORDER BY CASE WHEN status IN ('発送済', 'キャンセル') THEN 1 ELSE 0 END ASC, created_at ASC, id ASC"
          : 'ORDER BY created_at DESC, id DESC';

    const whereSql = conditions.length
      ? `WHERE ${conditions.join(' AND ')}`
      : '';
    const result = await query(
      `SELECT * FROM orders ${whereSql} ${orderBySql}`,
      params,
    );

    const orders = result.rows.map((row) => ({
      ...row,
      order_number: row.order_number || `CH-${String(row.id).padStart(6, '0')}`,
      customer_phone: row.customer_phone || '',
      items: JSON.parse(row.items_json || '[]'),
    }));
    res.json({ orders });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: '注文の取得に失敗しました' });
  }
});

// [管理画面] 注文ステータス更新
app.patch('/api/orders/:id', basicAuth, async (req, res) => {
  try {
    const id = Number(req.params.id);
    const status = String(req.body?.status || '').trim();
    if (!status) {
      return res.status(400).json({ error: 'ステータスを指定してください' });
    }
    const result = await query(
      'UPDATE orders SET status = $1 WHERE id = $2 RETURNING *',
      [status, id],
    );
    if (!result.rows[0]) {
      return res.status(404).json({ error: '注文が見つかりません' });
    }
    res.json({ ok: true, order: result.rows[0] });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: '注文の更新に失敗しました' });
  }
});

app.get('/admin', basicAuth, (_req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'admin.html'));
});
app.get('/design', basicAuth, (_req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'design.html'));
});

app.listen(PORT, () => {
  console.log(`ちゃなすとあ サーバー起動中: http://localhost:${PORT}`);
  console.log(`ショップ管理画面: http://localhost:${PORT}/admin`);
});
