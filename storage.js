const crypto = require('crypto');
const { createClient } = require('@supabase/supabase-js');

const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_KEY =
  process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY;
const BUCKET = process.env.SUPABASE_STORAGE_BUCKET || 'store-uploads';

const supabase =
  SUPABASE_URL && SUPABASE_KEY
    ? createClient(SUPABASE_URL, SUPABASE_KEY, {
        auth: { persistSession: false },
      })
    : null;

const MIME_TO_EXT = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
};

async function uploadDataUrlToSupabase(filename, dataUrl) {
  if (!supabase) {
    throw new Error('Supabase Storage の環境変数が未設定です');
  }

  const match = String(dataUrl || '').match(
    /^data:(image\/[a-zA-Z0-9+.-]+);base64,(.+)$/,
  );
  if (!match) {
    throw new Error('対応していない画像データ形式です');
  }

  const mime = match[1].toLowerCase();
  const ext = MIME_TO_EXT[mime];
  if (!ext) {
    throw new Error('JPEG / PNG / WebP / GIF のみアップロードできます');
  }

  const buffer = Buffer.from(match[2], 'base64');
  const maxBytes = 5 * 1024 * 1024;
  if (buffer.length > maxBytes) {
    throw new Error('画像サイズは5MB以下にしてください');
  }

  const safeBase = String(filename || 'image')
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .slice(0, 32);
  const objectPath = `uploads/${Date.now()}-${crypto
    .randomBytes(4)
    .toString('hex')}-${safeBase}.${ext}`;

  const { error } = await supabase.storage
    .from(BUCKET)
    .upload(objectPath, buffer, { contentType: mime, upsert: false });
  if (error) {
    throw new Error(`Storageアップロード失敗: ${error.message}`);
  }

  const { data } = supabase.storage.from(BUCKET).getPublicUrl(objectPath);
  return data.publicUrl;
}

module.exports = { uploadDataUrlToSupabase };
