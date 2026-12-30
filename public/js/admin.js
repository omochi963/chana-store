(function () {
  let productsCache = [];
  let currentFilteredOrders = [];

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function formatYen(n) {
    return '¥' + Number(n || 0).toLocaleString('ja-JP');
  }

  function normalizeAdminOptions(raw) {
    let list = raw;
    if (typeof raw === 'string') {
      try {
        list = JSON.parse(raw || '[]');
      } catch (_) {
        list = [];
      }
    }
    if (!Array.isArray(list)) return [];
    return list
      .map((o) => ({
        label: String(o?.label ?? o?.name ?? '').trim(),
        price_delta: Math.max(
          0,
          Math.round(Number(o?.price_delta ?? o?.priceDelta ?? 0) || 0),
        ),
      }))
      .filter((o) => Boolean(o.label));
  }

  function collectOptionsFromForm() {
    const container = document.getElementById('prod-options-rows');
    if (!container) return [];
    const rowEls = [...container.querySelectorAll('[data-option-row]')];
    const seen = new Set();
    const result = [];

    for (const rowEl of rowEls) {
      const label = String(
        rowEl.querySelector('.prod-opt-label')?.value || '',
      ).trim();
      const deltaRaw = Number(
        rowEl.querySelector('.prod-opt-delta')?.value || 0,
      );
      const priceDelta = Number.isFinite(deltaRaw)
        ? Math.max(0, Math.round(deltaRaw))
        : 0;
      if (!label || seen.has(label)) continue;
      seen.add(label);
      result.push({ label, price_delta: priceDelta });
    }
    return result;
  }

  function renderOptionRows(options = []) {
    const container = document.getElementById('prod-options-rows');
    if (!container) return;

    const rows = Array.isArray(options) ? options : [];
    if (rows.length === 0) {
      container.innerHTML =
        '<div style="font-size:12px;color:var(--ink-muted);">オプション未設定（空欄のままでも登録できます）</div>';
      return;
    }

    container.innerHTML = rows
      .map(
        (opt, idx) => `
          <div class="admin-upload-row" data-option-row="${idx}" style="gap:8px;">
            <input
              type="text"
              class="chana-form-input prod-opt-label"
              placeholder="オプション名（例：Lサイズ）"
              value="${escapeHtml(opt.label)}"
              style="flex:2 1 180px;"
            >
            <input
              type="number"
              class="chana-form-input prod-opt-delta"
              placeholder="＋価格（円）"
              min="0"
              step="1"
              value="${Number(opt.price_delta || 0)}"
              style="flex:1 1 120px;"
            >
            <button type="button" class="btn-sm btn-sm--danger" data-remove-option-row="${idx}">削除</button>
          </div>
        `,
      )
      .join('');

    container.querySelectorAll('[data-remove-option-row]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const targetIdx = Number(btn.getAttribute('data-remove-option-row'));
        const current = collectOptionsFromForm();
        current.splice(targetIdx, 1);
        renderOptionRows(current);
      });
    });
  }

  function bindOptionRowsControls() {
    const addBtn = document.getElementById('add-option-row-btn');
    if (!addBtn) return;
    addBtn.addEventListener('click', () => {
      const current = collectOptionsFromForm();
      current.push({ label: '', price_delta: 0 });
      renderOptionRows(current);
    });
  }

  function initAdminTabs() {
    const buttons = [...document.querySelectorAll('[data-admin-tab]')];
    const panels = [...document.querySelectorAll('[data-admin-panel]')];
    if (!buttons.length || !panels.length) return;

    function activateTab(tabName, updateHash = true) {
      const valid = panels.some(
        (p) => p.getAttribute('data-admin-panel') === tabName,
      );
      const target = valid ? tabName : 'orders';

      buttons.forEach((btn) => {
        const active = btn.getAttribute('data-admin-tab') === target;
        btn.classList.toggle('is-active', active);
        btn.setAttribute('aria-selected', String(active));
      });

      panels.forEach((panel) => {
        const match = panel.getAttribute('data-admin-panel') === target;
        panel.hidden = !match;
      });

      if (updateHash) {
        history.replaceState(null, '', `#tab=${target}`);
      }
    }

    buttons.forEach((btn) => {
      btn.addEventListener('click', () => {
        activateTab(btn.getAttribute('data-admin-tab'));
      });
    });

    document.addEventListener('click', (e) => {
      if (e.target.closest('[data-edit-id]')) {
        activateTab('products');
      }
    });

    const match = window.location.hash.match(/^#tab=([a-z0-9_-]+)$/i);
    activateTab(match ? match[1] : 'orders', false);
  }

  function readFileAsDataUrl(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () =>
        reject(new Error('ファイルの読み込みに失敗しました'));
      reader.readAsDataURL(file);
    });
  }

  function syncProductImagePreview(url) {
    const preview = document.getElementById('prod-image-preview');
    if (!preview) return;
    const clean = String(url || '').trim();
    if (!clean) {
      preview.removeAttribute('src');
      preview.style.display = 'none';
      return;
    }
    preview.src = clean;
    preview.style.display = 'block';
  }

  function resetProductImageUploader() {
    const fileInput = document.getElementById('prod-image-file');
    const statusEl = document.getElementById('prod-upload-status');
    if (fileInput) fileInput.value = '';
    if (statusEl) statusEl.textContent = '';
    syncProductImagePreview('');
  }

  async function uploadSelectedProductImage() {
    const fileInput = document.getElementById('prod-image-file');
    const urlInput = document.getElementById('prod-image');
    const statusEl = document.getElementById('prod-upload-status');
    const uploadBtn = document.getElementById('prod-upload-btn');

    const file = fileInput?.files?.[0];
    if (!file) {
      if (statusEl) statusEl.textContent = '画像ファイルを選択してください。';
      return;
    }

    if (uploadBtn) uploadBtn.disabled = true;
    if (statusEl) statusEl.textContent = 'アップロード中...';

    try {
      const dataUrl = await readFileAsDataUrl(file);
      const res = await fetch('/api/upload', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          filename: file.name,
          dataUrl,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.url) {
        throw new Error(data.error || 'アップロードに失敗しました');
      }

      if (urlInput) urlInput.value = data.url;
      syncProductImagePreview(data.url);
      if (statusEl)
        statusEl.textContent = 'アップロード完了（URLを反映しました）';
    } catch (err) {
      const msg = err.message || 'アップロードに失敗しました';
      if (statusEl) statusEl.textContent = msg;
      alert(msg);
    } finally {
      if (uploadBtn) uploadBtn.disabled = false;
    }
  }

  function bindProductImageUploader() {
    const fileInput = document.getElementById('prod-image-file');
    const uploadBtn = document.getElementById('prod-upload-btn');
    const urlInput = document.getElementById('prod-image');

    if (uploadBtn) {
      uploadBtn.addEventListener('click', uploadSelectedProductImage);
    }
    if (fileInput) {
      fileInput.addEventListener('change', () => {
        if (fileInput.files?.[0]) {
          uploadSelectedProductImage();
        }
      });
    }
    if (urlInput) {
      urlInput.addEventListener('input', () =>
        syncProductImagePreview(urlInput.value),
      );
    }
  }

  function parseOrderDate(createdAt) {
    if (!createdAt) return null;
    const normalized = String(createdAt).includes('T')
      ? String(createdAt)
      : String(createdAt).replace(' ', 'T');
    const d = new Date(normalized);
    return Number.isNaN(d.getTime()) ? null : d;
  }

  function formatDateShort(createdAt) {
    const d = parseOrderDate(createdAt);
    if (!d) return String(createdAt || '');
    const yyyy = d.getFullYear();
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    const hh = String(d.getHours()).padStart(2, '0');
    const min = String(d.getMinutes()).padStart(2, '0');
    return `${yyyy}/${mm}/${dd} ${hh}:${min}`;
  }

  function getOrderShippingMeta(order) {
    const status = order.status || '';
    if (status === '発送済') {
      return {
        elapsedText: '発送完了',
        days: 0,
        priorityLabel: '完了',
        badgeBg: '#e8f3ec',
        badgeColor: '#25603b',
      };
    }
    if (status === 'キャンセル') {
      return {
        elapsedText: '-',
        days: 0,
        priorityLabel: '対象外',
        badgeBg: '#efefef',
        badgeColor: '#666666',
      };
    }

    const created = parseOrderDate(order.created_at);
    const days = created
      ? Math.max(
          0,
          Math.floor((Date.now() - created.getTime()) / (1000 * 60 * 60 * 24)),
        )
      : 0;

    let priorityLabel = '通常';
    let badgeBg = '#f5efe6';
    let badgeColor = '#6b4f3b';

    if (days >= 3) {
      priorityLabel = '高（急ぎ）';
      badgeBg = '#fde8e8';
      badgeColor = '#a12626';
    } else if (days >= 2) {
      priorityLabel = '中（注意）';
      badgeBg = '#fff4db';
      badgeColor = '#8a5a00';
    }

    return {
      elapsedText: `経過 ${days} 日`,
      days,
      priorityLabel,
      badgeBg,
      badgeColor,
    };
  }

  function escapeCsvCell(val) {
    const str = String(val ?? '');
    if (/[",\n\r]/.test(str)) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  }

  function exportOrdersCsv(orders) {
    const headers = [
      '注文番号',
      '注文日時',
      '経過日数',
      '優先度',
      '購入者名',
      '電話番号',
      'メールアドレス',
      'お届け先',
      '注文内容',
      '合計金額',
      '決済方法',
      'ステータス',
    ];

    const rows = orders.map((o) => {
      const meta = getOrderShippingMeta(o);
      const itemsText = (o.items || [])
        .map((i) => `${i.title}×${i.qty}`)
        .join(' / ');
      return [
        o.order_number || `#${o.id}`,
        o.created_at || '',
        meta.elapsedText,
        meta.priorityLabel,
        o.customer_name || '',
        o.customer_phone || '',
        o.customer_email || '',
        o.customer_address || '',
        itemsText,
        Number(o.total_amount || 0),
        o.payment_method || '',
        o.status || '',
      ]
        .map(escapeCsvCell)
        .join(',');
    });

    const bom = '\uFEFF';
    const csvContent =
      bom + [headers.map(escapeCsvCell).join(','), ...rows].join('\r\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);

    const link = document.createElement('a');
    const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    link.href = url;
    link.download = `chana-orders-${stamp}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  }

  function exportOrdersPdf(orders) {
    const rowsHtml = orders
      .map((o) => {
        const meta = getOrderShippingMeta(o);
        const itemsText = (o.items || [])
          .map((i) => `${escapeHtml(i.title)}×${escapeHtml(i.qty)}`)
          .join('<br>');
        return `
          <tr>
            <td><strong>${escapeHtml(o.order_number || `#${o.id}`)}</strong></td>
            <td>${escapeHtml(formatDateShort(o.created_at))}<br><small>${escapeHtml(meta.elapsedText)}</small></td>
            <td>${escapeHtml(meta.priorityLabel)}</td>
            <td>
              <strong>${escapeHtml(o.customer_name || '')}</strong><br>
              <small>TEL: ${escapeHtml(o.customer_phone || '-')}</small><br>
              <small>${escapeHtml(o.customer_email || '')}</small>
            </td>
            <td>${itemsText}</td>
            <td style="text-align:right;">${formatYen(o.total_amount)}</td>
            <td>${escapeHtml(o.payment_method || '')}</td>
            <td>${escapeHtml(o.status || '')}</td>
          </tr>
        `;
      })
      .join('');

    const printWin = window.open('', '_blank', 'width=960,height=700');
    if (!printWin) {
      alert(
        'ポップアップがブロックされました。ブラウザのポップアップ許可後に再度お試しください。',
      );
      return;
    }

    const generatedAt = new Date().toLocaleString('ja-JP');
    const openScriptTag = '<scr' + 'ipt>';
    const closeScriptTag = '</scr' + 'ipt>';

    const htmlDoc =
      '<!doctype html>' +
      '<html lang="ja">' +
      '<head>' +
      '<meta charset="utf-8">' +
      '<title>注文一覧レポート（ちゃなすとあ）</title>' +
      '<style>' +
      'body { font-family: sans-serif; margin: 24px; color: #2b211b; }' +
      'h1 { font-size: 18px; margin: 0 0 6px; }' +
      '.meta { font-size: 12px; color: #666; margin-bottom: 14px; }' +
      'table { width: 100%; border-collapse: collapse; font-size: 11px; }' +
      'th, td { border: 1px solid #ccc; padding: 6px 8px; vertical-align: top; text-align: left; }' +
      'th { background: #f5efe6; }' +
      '@media print { body { margin: 8mm; } }' +
      '</style>' +
      '</head>' +
      '<body>' +
      '<h1>ちゃなすとあ 注文一覧</h1>' +
      `<div class="meta">出力日時: ${escapeHtml(generatedAt)} / 件数: ${orders.length}件（PDFとして保存を選択して出力してください）</div>` +
      '<table>' +
      '<thead>' +
      '<tr>' +
      '<th>注文番号</th>' +
      '<th>注文日 / 経過</th>' +
      '<th>優先度</th>' +
      '<th>購入者・連絡先</th>' +
      '<th>注文内容</th>' +
      '<th>合計</th>' +
      '<th>決済</th>' +
      '<th>状態</th>' +
      '</tr>' +
      '</thead>' +
      `<tbody>${rowsHtml}</tbody>` +
      '</table>' +
      openScriptTag +
      'window.onload = function () { window.print(); };' +
      closeScriptTag +
      '</body>' +
      '</html>';

    printWin.document.write(htmlDoc);
    printWin.document.close();
  }

  function resetProductForm() {
    document.getElementById('prod-id').value = '';
    document.getElementById('product-form').reset();
    document.getElementById('prod-category').value = 'カフェステッカー';
    document.getElementById('prod-tags').value = '';
    document.getElementById('prod-stock').value = '10';
    document.getElementById('prod-submit-btn').textContent = '商品を保存';
    document.getElementById('prod-cancel-edit').hidden = true;
    resetProductImageUploader();
    renderOptionRows([]);
  }

  async function saveInlineTaxonomy(productId, category, tags) {
    const prod = productsCache.find(
      (item) => Number(item.id) === Number(productId),
    );
    if (!prod) return;

    const payload = {
      title: prod.title,
      price: prod.price,
      proper_price: prod.proper_price ?? '',
      category: String(category || '未分類').trim(),
      tags: String(tags || '').trim(),
      stock: prod.stock,
      image_url: prod.image_url || '',
      is_popular: prod.is_popular ? 1 : 0,
      description: prod.description || '',
      options: normalizeAdminOptions(prod.options ?? prod.options_json),
    };

    const res = await fetch(`/api/products/${productId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!res.ok) {
      alert(data.error || 'カテゴリ・タグの保存に失敗しました');
      return;
    }

    await Promise.all([loadProducts(), loadTaxonomies()]);
  }

  async function loadProducts() {
    const res = await fetch('/api/products');
    const data = await res.json();
    productsCache = data.products || [];

    const tbody = document.getElementById('admin-products-tbody');
    tbody.innerHTML = productsCache
      .map((p) => {
        const thumbSrc =
          p.image_url ||
          `https://placehold.co/120x120/F3E8DA/7A4E34?text=${encodeURIComponent(p.title)}`;
        const opts = normalizeAdminOptions(p.options ?? p.options_json);
        const optSummary = opts.length
          ? `<div style="font-size:11px;color:var(--ink-muted);margin-top:2px;">必須オプション: ${opts.map((o) => `${escapeHtml(o.label)}(+${formatYen(o.price_delta)})`).join(' / ')}</div>`
          : '';
        return `
          <tr data-prod-row="${p.id}">
            <td>#${p.id}</td>
            <td><img class="admin-thumb" src="${escapeHtml(thumbSrc)}" alt="${escapeHtml(p.title)}"></td>
            <td>
              <strong>${escapeHtml(p.title)}</strong>
              ${optSummary}
            </td>
            <td>
              <input
                type="text"
                class="admin-inline-input"
                list="category-suggestions"
                data-inline-cat="${p.id}"
                value="${escapeHtml(p.category || '')}"
                aria-label="カテゴリ編集"
              >
            </td>
            <td>
              <input
                type="text"
                class="admin-inline-input"
                data-inline-tags="${p.id}"
                value="${escapeHtml(p.tags || '')}"
                placeholder="例：ラテ, 新作"
                aria-label="タグ編集"
              >
              <div class="admin-inline-actions">
                <button type="button" class="btn-sm btn-sm--primary" data-save-inline="${p.id}">反映</button>
              </div>
            </td>
            <td>${formatYen(p.price)}</td>
            <td>${p.stock}</td>
            <td>${p.is_popular ? '★人気' : '-'}</td>
            <td style="display:flex;gap:6px;flex-wrap:wrap;">
              <button type="button" class="btn-sm" data-edit-id="${p.id}">編集</button>
              <button type="button" class="btn-sm btn-sm--danger" data-del-prod-id="${p.id}">削除</button>
            </td>
          </tr>
        `;
      })
      .join('');

    tbody.querySelectorAll('[data-save-inline]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = Number(btn.getAttribute('data-save-inline'));
        const catInput = tbody.querySelector(`[data-inline-cat="${id}"]`);
        const tagsInput = tbody.querySelector(`[data-inline-tags="${id}"]`);
        btn.disabled = true;
        try {
          await saveInlineTaxonomy(
            id,
            catInput ? catInput.value : '',
            tagsInput ? tagsInput.value : '',
          );
        } finally {
          btn.disabled = false;
        }
      });
    });

    tbody
      .querySelectorAll('[data-inline-cat], [data-inline-tags]')
      .forEach((input) => {
        input.addEventListener('keydown', async (e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            const id = Number(
              input.getAttribute('data-inline-cat') ||
                input.getAttribute('data-inline-tags'),
            );
            const catInput = tbody.querySelector(`[data-inline-cat="${id}"]`);
            const tagsInput = tbody.querySelector(`[data-inline-tags="${id}"]`);
            await saveInlineTaxonomy(
              id,
              catInput ? catInput.value : '',
              tagsInput ? tagsInput.value : '',
            );
          }
        });
      });

    tbody.querySelectorAll('[data-edit-id]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const p = productsCache.find(
          (item) =>
            Number(item.id) === Number(btn.getAttribute('data-edit-id')),
        );
        if (!p) return;
        document.getElementById('prod-id').value = p.id;
        document.getElementById('prod-title').value = p.title;
        document.getElementById('prod-price').value = p.price;
        document.getElementById('prod-proper-price').value =
          p.proper_price ?? '';
        document.getElementById('prod-category').value = p.category;
        document.getElementById('prod-tags').value = p.tags || '';
        document.getElementById('prod-stock').value = p.stock;
        document.getElementById('prod-image').value = p.image_url || '';
        syncProductImagePreview(p.image_url || '');
        const fileInput = document.getElementById('prod-image-file');
        if (fileInput) fileInput.value = '';
        const statusEl = document.getElementById('prod-upload-status');
        if (statusEl) statusEl.textContent = '';
        document.getElementById('prod-popular').checked = Boolean(p.is_popular);
        document.getElementById('prod-desc').value = p.description || '';
        renderOptionRows(normalizeAdminOptions(p.options ?? p.options_json));
        document.getElementById('prod-submit-btn').textContent = '商品を更新';
        document.getElementById('prod-cancel-edit').hidden = false;
        window.scrollTo({ top: 0, behavior: 'smooth' });
      });
    });

    tbody.querySelectorAll('[data-del-prod-id]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.getAttribute('data-del-prod-id');
        if (!confirm('この商品を削除しますか？')) return;
        await fetch(`/api/products/${id}`, { method: 'DELETE' });
        await Promise.all([loadProducts(), loadTaxonomies()]);
      });
    });
  }

  async function loadTaxonomies() {
    const res = await fetch('/api/taxonomies');
    if (!res.ok) return;
    const data = await res.json();

    const datalist = document.getElementById('category-suggestions');
    if (datalist) {
      datalist.innerHTML = (data.categories || [])
        .map((c) => `<option value="${escapeHtml(c.name)}"></option>`)
        .join('');
    }

    const catTbody = document.getElementById('admin-categories-tbody');
    if (catTbody) {
      catTbody.innerHTML = (data.categories || [])
        .map(
          (c) => `
            <tr>
              <td>${escapeHtml(c.name)}</td>
              <td>${c.count}</td>
              <td style="display:flex;gap:6px;flex-wrap:wrap;">
                <button type="button" class="btn-sm" data-rename-cat="${escapeHtml(c.name)}">名称変更</button>
                <button type="button" class="btn-sm btn-sm--danger" data-del-cat="${escapeHtml(c.name)}">削除</button>
              </td>
            </tr>
          `,
        )
        .join('');

      catTbody.querySelectorAll('[data-rename-cat]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const from = btn.getAttribute('data-rename-cat');
          const to = prompt(
            `カテゴリ「${from}」の新しい名前を入力してください`,
            from,
          );
          if (!to || !to.trim() || to.trim() === from) return;
          await fetch('/api/taxonomies/categories', {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'rename', from, to: to.trim() }),
          });
          await Promise.all([loadProducts(), loadTaxonomies()]);
        });
      });

      catTbody.querySelectorAll('[data-del-cat]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const from = btn.getAttribute('data-del-cat');
          if (
            !confirm(
              `カテゴリ「${from}」を削除し、対象商品を「未分類」へ移動しますか？`,
            )
          )
            return;
          await fetch('/api/taxonomies/categories', {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'delete', from }),
          });
          await Promise.all([loadProducts(), loadTaxonomies()]);
        });
      });
    }

    const tagTbody = document.getElementById('admin-tags-tbody');
    if (tagTbody) {
      tagTbody.innerHTML = (data.tags || [])
        .map(
          (t) => `
            <tr>
              <td>#${escapeHtml(t.name)}</td>
              <td>${t.count}</td>
              <td style="display:flex;gap:6px;flex-wrap:wrap;">
                <button type="button" class="btn-sm" data-rename-tag="${escapeHtml(t.name)}">名称変更</button>
                <button type="button" class="btn-sm btn-sm--danger" data-del-tag="${escapeHtml(t.name)}">削除</button>
              </td>
            </tr>
          `,
        )
        .join('');

      tagTbody.querySelectorAll('[data-rename-tag]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const from = btn.getAttribute('data-rename-tag');
          const to = prompt(
            `タグ「#${from}」の新しい名前を入力してください`,
            from,
          );
          if (!to || !to.trim() || to.trim() === from) return;
          await fetch('/api/taxonomies/tags', {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'rename', from, to: to.trim() }),
          });
          await Promise.all([loadProducts(), loadTaxonomies()]);
        });
      });

      tagTbody.querySelectorAll('[data-del-tag]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const from = btn.getAttribute('data-del-tag');
          if (!confirm(`タグ「#${from}」を全商品から外しますか？`)) return;
          await fetch('/api/taxonomies/tags', {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'delete', from }),
          });
          await Promise.all([loadProducts(), loadTaxonomies()]);
        });
      });
    }
  }

  async function loadNotices() {
    const res = await fetch('/api/notices');
    const data = await res.json();
    const list = document.getElementById('admin-notices-list');
    list.innerHTML = (data.notices || [])
      .map(
        (n) => `
          <li style="display:flex;justify-content:space-between;align-items:flex-start;gap:12px;">
            <div>
              <span class="chana-notice-list__date">${escapeHtml(n.published_date)}</span>
              ${Number(n.is_important) === 1 ? '<span class="chana-notice-badge--important">重要</span>' : ''}
              <span class="chana-notice-list__title">${escapeHtml(n.title)}</span>
              <span class="chana-notice-list__text">${escapeHtml(n.body)}</span>
            </div>
            <button type="button" class="btn-sm btn-sm--danger" data-del-notice="${n.id}">削除</button>
          </li>
        `,
      )
      .join('');

    list.querySelectorAll('[data-del-notice]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        await fetch(`/api/notices/${btn.getAttribute('data-del-notice')}`, {
          method: 'DELETE',
        });
        await loadNotices();
      });
    });
  }

  async function loadOrders() {
    const qEl = document.getElementById('order-search-input');
    const statusEl = document.getElementById('order-status-filter');
    const sortEl = document.getElementById('order-sort-select');
    const summaryEl = document.getElementById('order-summary-text');
    const tbody = document.getElementById('admin-orders-tbody');
    if (!tbody) return;

    const params = new URLSearchParams();
    if (qEl && qEl.value.trim()) params.set('q', qEl.value.trim());
    if (statusEl && statusEl.value) params.set('status', statusEl.value);
    if (sortEl && sortEl.value) params.set('sort', sortEl.value);

    const res = await fetch(`/api/orders?${params.toString()}`);
    const data = await res.json();
    currentFilteredOrders = data.orders || [];

    if (summaryEl) {
      const urgentCount = currentFilteredOrders.filter(
        (o) =>
          getOrderShippingMeta(o).days >= 3 &&
          !['発送済', 'キャンセル'].includes(o.status),
      ).length;
      summaryEl.textContent = `表示件数：${currentFilteredOrders.length}件${
        urgentCount > 0 ? `（発送急ぎ：${urgentCount}件）` : ''
      }`;
    }

    const statuses = [
      '新規注文',
      '支払い待ち',
      '入金確認済',
      '発送済',
      'キャンセル',
    ];

    tbody.innerHTML = currentFilteredOrders
      .map((o) => {
        const itemsText = (o.items || [])
          .map((i) => `${i.title}×${i.qty}`)
          .join(', ');
        const meta = getOrderShippingMeta(o);
        const options = statuses
          .map(
            (st) =>
              `<option value="${st}" ${o.status === st ? 'selected' : ''}>${st}</option>`,
          )
          .join('');

        return `
          <tr>
            <td><strong>${escapeHtml(o.order_number || `#${o.id}`)}</strong></td>
            <td>
              <div>${escapeHtml(formatDateShort(o.created_at))}</div>
              <div style="font-size:11px;color:var(--ink-muted);">${escapeHtml(meta.elapsedText)}</div>
            </td>
            <td>
              <span class="admin-priority-badge" style="background:${meta.badgeBg};color:${meta.badgeColor};">
                ${escapeHtml(meta.priorityLabel)}
              </span>
            </td>
            <td>
              <div><strong>${escapeHtml(o.customer_name)}</strong></div>
              <div style="font-size:11px;color:var(--ink-muted);">TEL: ${escapeHtml(o.customer_phone || '-')}</div>
              <div style="font-size:11px;color:var(--ink-muted);">${escapeHtml(o.customer_email)}</div>
            </td>
            <td>${escapeHtml(itemsText)}</td>
            <td>${formatYen(o.total_amount)}</td>
            <td>${escapeHtml(o.payment_method)}</td>
            <td>
              <select class="chana-filter-select" data-order-status="${o.id}" style="min-height:32px;padding:2px 8px;">
                ${options}
              </select>
            </td>
          </tr>
        `;
      })
      .join('');

    tbody.querySelectorAll('[data-order-status]').forEach((sel) => {
      sel.addEventListener('change', async () => {
        const id = sel.getAttribute('data-order-status');
        await fetch(`/api/orders/${id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ status: sel.value }),
        });
        await loadOrders();
      });
    });
  }

  document
    .getElementById('product-form')
    .addEventListener('submit', async (e) => {
      e.preventDefault();
      const id = document.getElementById('prod-id').value;
      const payload = {
        title: document.getElementById('prod-title').value,
        price: document.getElementById('prod-price').value,
        proper_price: document.getElementById('prod-proper-price').value,
        category: document.getElementById('prod-category').value,
        tags: document.getElementById('prod-tags').value,
        stock: document.getElementById('prod-stock').value,
        image_url: document.getElementById('prod-image').value,
        is_popular: document.getElementById('prod-popular').checked ? 1 : 0,
        description: document.getElementById('prod-desc').value,
        options: collectOptionsFromForm(),
      };

      const url = id ? `/api/products/${id}` : '/api/products';
      const method = id ? 'PUT' : 'POST';
      const res = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) {
        alert(data.error || '保存に失敗しました');
        return;
      }
      resetProductForm();
      await Promise.all([loadProducts(), loadTaxonomies()]);
    });

  document
    .getElementById('prod-cancel-edit')
    .addEventListener('click', resetProductForm);

  document
    .getElementById('notice-form')
    .addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const res = await fetch('/api/notices', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          published_date: fd.get('published_date'),
          title: fd.get('title'),
          body: fd.get('body'),
          is_important: document.getElementById('notice-important').checked
            ? 1
            : 0,
        }),
      });
      if (res.ok) {
        e.target.reset();
        await loadNotices();
      }
    });

  const searchInput = document.getElementById('order-search-input');
  const statusFilter = document.getElementById('order-status-filter');
  const sortSelect = document.getElementById('order-sort-select');
  const csvBtn = document.getElementById('export-orders-csv-btn');
  const pdfBtn = document.getElementById('export-orders-pdf-btn');

  if (searchInput) searchInput.addEventListener('input', loadOrders);
  if (statusFilter) statusFilter.addEventListener('change', loadOrders);
  if (sortSelect) sortSelect.addEventListener('change', loadOrders);
  if (csvBtn)
    csvBtn.addEventListener('click', () =>
      exportOrdersCsv(currentFilteredOrders),
    );
  if (pdfBtn)
    pdfBtn.addEventListener('click', () =>
      exportOrdersPdf(currentFilteredOrders),
    );

  initAdminTabs();
  bindProductImageUploader();
  bindOptionRowsControls();
  renderOptionRows([]);
  loadProducts();
  loadTaxonomies();
  loadNotices();
  loadOrders();
})();
