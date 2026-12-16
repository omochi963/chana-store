const path = require('path');
const { DatabaseSync } = require('node:sqlite');

const dbPath = path.join(__dirname, 'store.sqlite');
const db = new DatabaseSync(dbPath);

db.transaction = function (fn) {
  return function (...args) {
    db.exec('BEGIN');
    try {
      const result = fn(...args);
      db.exec('COMMIT');
      return result;
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  };
};

db.exec(`
  PRAGMA foreign_keys = ON;

  CREATE TABLE IF NOT EXISTS products (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    price INTEGER NOT NULL,
    proper_price INTEGER,
    category TEXT NOT NULL DEFAULT 'カフェステッカー',
    tags TEXT NOT NULL DEFAULT '',
    stock INTEGER NOT NULL DEFAULT 0,
    is_popular INTEGER NOT NULL DEFAULT 0,
    image_url TEXT NOT NULL DEFAULT '',
    description TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
  );

  CREATE TABLE IF NOT EXISTS notices (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    published_date TEXT NOT NULL,
    title TEXT NOT NULL,
    body TEXT NOT NULL,
    is_important INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
  );

  CREATE TABLE IF NOT EXISTS orders (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    customer_name TEXT NOT NULL,
    customer_email TEXT NOT NULL,
    customer_address TEXT NOT NULL,
    payment_method TEXT NOT NULL DEFAULT 'クレジットカード',
    total_amount INTEGER NOT NULL,
    items_json TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT '新規注文',
    created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
  );

  CREATE TABLE IF NOT EXISTS site_settings (
    setting_key TEXT PRIMARY KEY,
    setting_value TEXT NOT NULL DEFAULT ''
  );
`);

// 既存DBに tags / is_important カラムがない場合は自動追加
const productColumns = db.prepare('PRAGMA table_info(products)').all();
if (!productColumns.some((col) => col.name === 'tags')) {
  db.exec("ALTER TABLE products ADD COLUMN tags TEXT NOT NULL DEFAULT ''");
}

const noticeColumns = db.prepare('PRAGMA table_info(notices)').all();
if (!noticeColumns.some((col) => col.name === 'is_important')) {
  db.exec(
    'ALTER TABLE notices ADD COLUMN is_important INTEGER NOT NULL DEFAULT 0',
  );
}

// サイトデザイン設定の初期値
const insertSetting = db.prepare(`
  INSERT OR IGNORE INTO site_settings (setting_key, setting_value) VALUES (?, ?)
`);
const defaultSettings = {
  logo_url: '',
  header_image_url: '',
  banner_url:
    'https://placehold.co/1400x500/F3E8DA/7A4E34?text=Chana+Store+%7C+Cafe+Stickers',
  banner_text: 'ほっとひと息つくカフェ時間と、手描きのぬくもり。',
  cart_icon_style: 'cart',
  search_icon_style: 'loupe',
  icon_btn_size: '36',
  icon_size: '18',
  header_padding_v: '8',
  logo_desktop: '66',
  banner_height_desktop: '320',
  banner_height_mobile: '200',
  main_max_width: '1120',
  section_gap: '34',
};
for (const [k, v] of Object.entries(defaultSettings)) {
  insertSetting.run(k, v);
}

const productCount = db
  .prepare('SELECT COUNT(*) AS cnt FROM products')
  .get().cnt;
if (productCount === 0) {
  const insertProduct = db.prepare(`
    INSERT INTO products (title, price, proper_price, category, tags, stock, is_popular, image_url, description)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const sampleProducts = [
    [
      'モーニングラテ 手描きステッカー',
      480,
      null,
      'カフェステッカー',
      'カフェ, ラテ, 手描き',
      15,
      1,
      'https://placehold.co/600x600/F3E8DA/7A4E34?text=Morning+Latte',
      'ほっとひと息つく朝のコーヒータイムを描いた手描きオリジナルステッカーです。手帳やノート、スマホケースに貼って楽しめます。',
    ],
    [
      '焼き菓子とティータイム シールセット',
      780,
      880,
      'セットアイテム',
      '焼き菓子, 紅茶, コラージュ',
      8,
      1,
      'https://placehold.co/600x600/EFE4D6/3B2D26?text=Tea+Time+Set',
      'スコーンやクッキー、紅茶ポットをモチーフにしたコラージュ向けステッカーセットです。',
    ],
    [
      '純喫茶のクリームソーダ ステッカー',
      520,
      null,
      'カフェステッカー',
      '純喫茶, クリームソーダ, レトロ',
      0,
      1,
      'https://placehold.co/600x600/F3E8DA/9A6748?text=Cream+Soda',
      'レトロなグラスとさくらんぼがポイントの手描きステッカー。現在在庫切れ中です。',
    ],
    [
      'ジャーナル日付＆フレーム シール',
      600,
      null,
      '手帳・コラージュ',
      '手帳デコ, フレーム, 日付',
      20,
      0,
      'https://placehold.co/600x600/FFFDF9/7A4E34?text=Journal+Frame',
      '日々の記録や日記のページづくりに使いやすい、やさしい色合いのフレーム＆ラベルステッカーです。',
    ],
  ];

  const insertMany = db.transaction((rows) => {
    for (const row of rows) insertProduct.run(...row);
  });
  insertMany(sampleProducts);
}

const noticeCount = db.prepare('SELECT COUNT(*) AS cnt FROM notices').get().cnt;
if (noticeCount === 0) {
  const insertNotice = db.prepare(`
    INSERT INTO notices (published_date, title, body, is_important)
    VALUES (?, ?, ?, ?)
  `);
  insertNotice.run(
    '2026.12.12',
    '「ちゃなすとあ」オンラインストアのご案内',
    'カフェ気分で楽しめる手描きのオリジナルステッカーを揃えました。ジャーナリングやコラージュ手帳のお供にぜひご覧ください。',
    1,
  );
  insertNotice.run(
    '2026.12.05',
    '手描き・手作りアイテムについて',
    'ひとつひとつ丁寧に制作しているため、色合いや仕上がりにわずかな個性があります。手仕事ならではのあたたかみをお楽しみください。',
    0,
  );
  insertNotice.run(
    '2026.12.01',
    '発送・お問い合わせについて',
    'ご注文後の発送目安やご不明点は「初めてご利用される方へ」またはお問い合わせフォームよりご確認ください。',
    0,
  );
}

module.exports = db;
