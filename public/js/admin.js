(function () {
  let productsCache = [];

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

  function updatePreview(imgEl, url) {
    if (!imgEl) return;
    const clean = String(url || '').trim();
    if (clean) {
      imgEl.src = clean;
      imgEl.hidden = false;
    } else {
      imgEl.removeAttribute('src');
      imgEl.hidden = true;
    }
  }

  async function uploadImageFile(file) {
    if (!file) return null;
    const dataUrl = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () =>
        reject(new Error('ファイルの読み込みに失敗しました'));
      reader.readAsDataURL(file);
    });

    const res = await fetch('/api/upload', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ filename: file.name, dataUrl }),
    });
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.error || '画像アップロードに失敗しました');
    }
    return data.url;
  }

  const prodImageFile = document.getElementById('prod-image-file');
  if (prodImageFile) {
    prodImageFile.addEventListener('change', async (e) => {
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      try {
        const url = await uploadImageFile(file);
        document.getElementById('prod-image').value = url;
        updatePreview(document.getElementById('prod-image-preview'), url);
      } catch (err) {
        alert(err.message);
      }
    });
  }

  const prodImageInput = document.getElementById('prod-image');
  if (prodImageInput) {
    prodImageInput.addEventListener('input', (e) => {
      updatePreview(
        document.getElementById('prod-image-preview'),
        e.target.value,
      );
    });
  }

  function resetProductForm() {
    document.getElementById('prod-id').value = '';
    document.getElementById('product-form').reset();
    document.getElementById('prod-category').value = 'カフェステッカー';
    document.getElementById('prod-tags').value = '';
    document.getElementById('prod-stock').value = '10';
    document.getElementById('prod-submit-btn').textContent = '商品を保存';
    document.getElementById('prod-cancel-edit').hidden = true;
    updatePreview(document.getElementById('prod-image-preview'), '');
  }

  async function loadProducts() {
    const res = await fetch('/api/products');
    const data = await res.json();
    productsCache = data.products || [];

    const tbody = document.getElementById('admin-products-tbody');
    tbody.innerHTML = productsCache
      .map(
        (p) => `
          <tr>
            <td>#${p.id}</td>
            <td>
              ${
                p.image_url
                  ? `<img src="${escapeHtml(p.image_url)}" alt="" style="width:44px;height:44px;object-fit:cover;border-radius:8px;border:1px solid var(--line-soft);">`
                  : '-'
              }
            </td>
            <td><strong>${escapeHtml(p.title)}</strong></td>
            <td>${escapeHtml(p.category)}</td>
            <td>${escapeHtml(p.tags || '-')}</td>
            <td>${formatYen(p.price)}</td>
            <td>${p.stock}</td>
            <td>${p.is_popular ? '★人気' : '-'}</td>
            <td style="display:flex;gap:6px;">
              <button type="button" class="btn-sm" data-edit-id="${p.id}">編集</button>
              <button type="button" class="btn-sm btn-sm--danger" data-del-prod-id="${p.id}">削除</button>
            </td>
          </tr>
        `,
      )
      .join('');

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
        document.getElementById('prod-image-file').value = '';
        updatePreview(
          document.getElementById('prod-image-preview'),
          p.image_url || '',
        );
        document.getElementById('prod-popular').checked = Boolean(p.is_popular);
        document.getElementById('prod-desc').value = p.description || '';
        document.getElementById('prod-submit-btn').textContent = '商品を更新';
        document.getElementById('prod-cancel-edit').hidden = false;
        document
          .getElementById('product-form')
          .scrollIntoView({ behavior: 'smooth' });
      });
    });

    tbody.querySelectorAll('[data-del-prod-id]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.getAttribute('data-del-prod-id');
        if (!confirm('この商品を削除しますか？')) return;
        await fetch(`/api/products/${id}`, { method: 'DELETE' });
        await loadProducts();
      });
    });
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
              <span class="chana-notice-list__date">
                ${escapeHtml(n.published_date)}
                ${Number(n.is_important) === 1 ? ' <span class="chana-notice-badge--important">重要</span>' : ''}
              </span>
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
    const res = await fetch('/api/orders');
    const data = await res.json();
    const tbody = document.getElementById('admin-orders-tbody');
    const statuses = ['新規注文', '入金確認済', '発送済', 'キャンセル'];

    tbody.innerHTML = (data.orders || [])
      .map((o) => {
        const itemsText = (o.items || [])
          .map((i) => `${i.title}×${i.qty}`)
          .join(', ');
        const options = statuses
          .map(
            (st) =>
              `<option value="${st}" ${o.status === st ? 'selected' : ''}>${st}</option>`,
          )
          .join('');
        return `
          <tr>
            <td>#${o.id}</td>
            <td>
              <div><strong>${escapeHtml(o.customer_name)}</strong></div>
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
      await loadProducts();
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
          is_important: fd.get('is_important') ? 1 : 0,
        }),
      });
      if (res.ok) {
        e.target.reset();
        await loadNotices();
      }
    });

  loadProducts();
  loadNotices();
  loadOrders();
})();
