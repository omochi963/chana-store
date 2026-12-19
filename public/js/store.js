(function () {
  const CART_KEY = 'chana_cart_v1';
  const NOTICE_EXCERPT_LEN = 45;
  let allProducts = [];
  let allNotices = [];
  let activeNoticeId = null;
  let cart = [];

  let lastProductReturnHash = '#top';
  let lastProductReturnLabel = 'ホームへ戻る';

  const CART_SVGS = {
    cart: '<circle cx="9" cy="20" r="1.5"></circle><circle cx="18" cy="20" r="1.5"></circle><path d="M2.5 4h2.5l2.2 11.2a1.5 1.5 0 0 0 1.5 1.2h9.8a1.5 1.5 0 0 0 1.5-1.1L21.5 8H6.1"></path>',
    bag: '<path d="M6 7h12l1 14H5L6 7z"></path><path d="M9 7a3 3 0 0 1 6 0"></path>',
    basket:
      '<path d="M5 10h14l-1.5 10h-11L5 10z"></path><path d="M8 10l4-6 4 6"></path>',
  };

  const SEARCH_SVGS = {
    loupe:
      '<circle cx="11" cy="11" r="7"></circle><line x1="20" y1="20" x2="16.65" y2="16.65"></line>',
    'loupe-plus':
      '<circle cx="11" cy="11" r="7.5" stroke-width="2.6"></circle><line x1="20.5" y1="20.5" x2="16.5" y2="16.5" stroke-width="2.6"></line>',
  };

  try {
    cart = JSON.parse(localStorage.getItem(CART_KEY) || '[]');
    if (!Array.isArray(cart)) cart = [];
  } catch (_) {
    cart = [];
  }

  function saveCart() {
    localStorage.setItem(CART_KEY, JSON.stringify(cart));
    renderCartBadge();
    renderCartPage();
  }

  function formatYen(num) {
    return '¥' + Number(num || 0).toLocaleString('ja-JP');
  }

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function parseTags(rawTags) {
    return String(rawTags || '')
      .split(/[,、#\s]+/)
      .map((t) => t.trim())
      .filter(Boolean);
  }

  function getCartCount() {
    return cart.reduce((sum, item) => sum + Number(item.qty || 0), 0);
  }

  function renderCartBadge() {
    const cnt = getCartCount();
    const headerEl = document.getElementById('header-cart-count');
    const drawerEl = document.getElementById('drawer-cart-count');
    if (headerEl) headerEl.textContent = String(cnt);
    if (drawerEl) drawerEl.textContent = String(cnt);
  }

  function setDetailBackButton(hash, label) {
    const btn = document.getElementById('chana-detail-back-btn');
    if (!btn) return;
    btn.href = hash;
    btn.textContent = label;
  }

  function jumpToSectionInstant(targetId) {
    const htmlEl = document.documentElement;
    const prevBehavior = htmlEl.style.scrollBehavior;
    htmlEl.style.scrollBehavior = 'auto';

    const targetEl = document.getElementById(targetId);
    if (targetEl) {
      const top = targetEl.getBoundingClientRect().top + window.scrollY - 12;
      window.scrollTo(0, Math.max(0, top));
    } else {
      window.scrollTo(0, 0);
    }

    requestAnimationFrame(() => {
      htmlEl.style.scrollBehavior = prevBehavior;
    });
  }

  function applyDesignSettings(s) {
    const root = document.documentElement;
    const iconBtnPx = Math.max(24, Number(s.icon_btn_size) || 36);
    const iconPx = Math.max(12, Number(s.icon_size) || 18);
    const headerPadV = Math.max(4, Number(s.header_padding_v) || 8);
    const logoDesktopPx = Math.max(32, Number(s.logo_desktop) || 66);
    const bannerDeskPx = Math.max(140, Number(s.banner_height_desktop) || 320);
    const bannerMobPx = Math.max(120, Number(s.banner_height_mobile) || 200);
    const mainMaxWidthPx = Math.max(720, Number(s.main_max_width) || 1120);
    const sectionGapPx = Math.max(12, Number(s.section_gap) || 34);

    root.style.setProperty('--icon-btn-size', `${iconBtnPx}px`);
    root.style.setProperty('--icon-size', `${iconPx}px`);
    root.style.setProperty('--header-padding-v', `${headerPadV}px`);
    root.style.setProperty('--logo-desktop', `${logoDesktopPx}px`);
    root.style.setProperty('--banner-height-desktop', `${bannerDeskPx}px`);
    root.style.setProperty('--banner-height-mobile', `${bannerMobPx}px`);
    root.style.setProperty('--main-max-width', `${mainMaxWidthPx}px`);
    root.style.setProperty('--section-gap', `${sectionGapPx}px`);

    const headerEl = document.getElementById('chana-site-header');
    if (headerEl) {
      headerEl.style.backgroundImage = s.header_image_url
        ? `url("${String(s.header_image_url).replace(/"/g, '')}")`
        : '';
    }

    const logoEl = document.getElementById('chana-site-logo');
    if (logoEl) {
      if (s.logo_url) {
        logoEl.innerHTML = `<img src="${escapeHtml(s.logo_url)}" alt="ちゃなすとあ">`;
      } else {
        logoEl.textContent = 'ちゃなすとあ';
      }
    }

    const bannerImg = document.getElementById('chana-banner-img');
    if (bannerImg && s.banner_url) {
      bannerImg.src = s.banner_url;
    }

    const bannerText = document.getElementById('chana-banner-text');
    if (
      bannerText &&
      typeof s.banner_text === 'string' &&
      s.banner_text.trim()
    ) {
      bannerText.textContent = s.banner_text.trim();
    }

    const cartSvgInner = CART_SVGS[s.cart_icon_style] || CART_SVGS.cart;
    document.querySelectorAll('.chana-cart-icon').forEach((svg) => {
      svg.setAttribute('viewBox', '0 0 24 24');
      svg.setAttribute('width', String(iconPx));
      svg.setAttribute('height', String(iconPx));
      svg.innerHTML = cartSvgInner;
    });

    const searchSvgInner =
      SEARCH_SVGS[s.search_icon_style] || SEARCH_SVGS.loupe;
    document.querySelectorAll('.chana-search-icon').forEach((svg) => {
      svg.setAttribute('viewBox', '0 0 24 24');
      svg.setAttribute('width', String(iconPx));
      svg.setAttribute('height', String(iconPx));
      svg.innerHTML = searchSvgInner;
    });
  }

  function openAddedPopup(product, qty) {
    const popup = document.getElementById('chana-added-popup');
    const desc = document.getElementById('chana-added-desc');
    if (desc && product) {
      desc.textContent = `「${product.title}」×${qty} をカートに入れました。`;
    }
    if (popup) popup.hidden = false;
  }

  function closeAddedPopup() {
    const popup = document.getElementById('chana-added-popup');
    if (popup) popup.hidden = true;
  }

  function addToCart(product, qty = 1) {
    if (!product || product.stock <= 0) return;
    const addQty = Math.max(1, Number(qty) || 1);
    const existing = cart.find((c) => c.productId === product.id);
    const currentQty = existing ? existing.qty : 0;
    const nextQty = Math.min(product.stock, currentQty + addQty);

    if (nextQty <= currentQty) {
      alert('これ以上在庫がありません');
      return;
    }

    const addedCount = nextQty - currentQty;
    if (existing) {
      existing.qty = nextQty;
      existing.stock = product.stock;
    } else {
      cart.push({
        productId: product.id,
        title: product.title,
        price: product.price,
        stock: product.stock,
        qty: nextQty,
      });
    }

    saveCart();
    openAddedPopup(product, addedCount);
  }

  function updateCartItemQty(index, delta) {
    const item = cart[index];
    if (!item) return;
    const prod = allProducts.find(
      (p) => Number(p.id) === Number(item.productId),
    );
    const maxStock = prod ? Number(prod.stock) : Number(item.stock || 99);
    const nextQty = Number(item.qty || 1) + delta;

    if (nextQty <= 0) {
      cart.splice(index, 1);
    } else if (nextQty > maxStock) {
      alert('在庫数を超えて追加できません');
      return;
    } else {
      item.qty = nextQty;
    }

    saveCart();
  }

  function renderProductCard(product) {
    const imgSrc =
      product.image_url ||
      `https://placehold.co/400x400/F3E8DA/7A4E34?text=${encodeURIComponent(product.title)}`;
    const stockLabel =
      product.stock > 0 ? `在庫: ${product.stock}` : 'SOLD OUT';
    const tags = parseTags(product.tags);
    const tagBadgesHtml = tags.length
      ? `<div class="chana-tag-list">${tags.map((t) => `<span class="chana-tag-badge">#${escapeHtml(t)}</span>`).join('')}</div>`
      : '';

    return `
      <li class="chana-item-card">
        <a class="chana-item-card__link" href="#sec-item-detail" data-item-id="${product.id}">
          <div class="chana-item-card__thumb">
            <img src="${escapeHtml(imgSrc)}" alt="${escapeHtml(product.title)}" loading="lazy">
          </div>
          <div class="chana-item-card__body">
            <span class="chana-item-card__meta">${escapeHtml(product.category)} / ${stockLabel}</span>
            <h3 class="chana-item-card__name">${escapeHtml(product.title)}</h3>
            ${tagBadgesHtml}
            <p class="chana-item-card__price">${formatYen(product.price)}</p>
          </div>
        </a>
      </li>
    `;
  }

  function renderHomeLists() {
    const newGrid = document.getElementById('chana-new-grid');
    const topPopGrid = document.getElementById('chana-top-popular-grid');
    const popPageGrid = document.getElementById('chana-popular-grid');
    const catList = document.getElementById('chana-quick-cat-list');
    const tagList = document.getElementById('chana-quick-tag-list');

    if (newGrid) {
      newGrid.innerHTML = allProducts
        .slice(0, 8)
        .map(renderProductCard)
        .join('');
    }

    const popularList = allProducts.filter((p) => Number(p.is_popular) === 1);
    if (topPopGrid) {
      topPopGrid.innerHTML = (popularList.length ? popularList : allProducts)
        .slice(0, 8)
        .map(renderProductCard)
        .join('');
    }
    if (popPageGrid) {
      popPageGrid.innerHTML = (popularList.length ? popularList : allProducts)
        .map(renderProductCard)
        .join('');
    }

    if (catList) {
      const categories = [
        ...new Set(allProducts.map((p) => p.category).filter(Boolean)),
      ];
      catList.innerHTML = categories
        .map(
          (cat) =>
            `<li><button type="button" data-category="${escapeHtml(cat)}">${escapeHtml(cat)}</button></li>`,
        )
        .join('');
    }

    if (tagList) {
      const tagsSet = new Set();
      for (const p of allProducts) {
        for (const t of parseTags(p.tags)) {
          tagsSet.add(t);
        }
      }
      const uniqueTags = [...tagsSet];
      tagList.innerHTML = uniqueTags.length
        ? uniqueTags
            .map(
              (tag) =>
                `<li><button type="button" data-tag="${escapeHtml(tag)}">#${escapeHtml(tag)}</button></li>`,
            )
            .join('')
        : '<li><span style="font-size:12px;color:var(--ink-muted);">タグ未設定</span></li>';
    }
  }

  function applyAllFilters() {
    const grid = document.getElementById('chana-all-grid');
    const kwInput = document.getElementById('chana-filter-keyword');
    const sortSelect = document.getElementById('chana-filter-sort');
    const stockCheck = document.getElementById('chana-filter-instock');
    const countEl = document.getElementById('chana-filter-count');
    const emptyEl = document.getElementById('chana-filter-empty');
    if (!grid || !kwInput || !sortSelect || !stockCheck) return;

    const kw = kwInput.value.trim().toLowerCase();
    const onlyStock = stockCheck.checked;
    const sort = sortSelect.value;

    let filtered = allProducts.filter((p) => {
      const matchKw =
        !kw ||
        String(p.title || '')
          .toLowerCase()
          .includes(kw) ||
        String(p.category || '')
          .toLowerCase()
          .includes(kw) ||
        String(p.tags || '')
          .toLowerCase()
          .includes(kw) ||
        String(p.description || '')
          .toLowerCase()
          .includes(kw);
      const matchStock = !onlyStock || Number(p.stock) > 0;
      return matchKw && matchStock;
    });

    if (sort === 'price-asc') {
      filtered = [...filtered].sort((a, b) => a.price - b.price);
    } else if (sort === 'price-desc') {
      filtered = [...filtered].sort((a, b) => b.price - a.price);
    }

    grid.innerHTML = filtered.map(renderProductCard).join('');
    if (countEl) countEl.textContent = `${filtered.length}件表示中`;
    if (emptyEl) emptyEl.hidden = filtered.length > 0;
  }

  function renderItemDetail(productId) {
    const box = document.getElementById('chana-detail-box');
    const prod = allProducts.find((p) => Number(p.id) === Number(productId));
    if (!box) return;

    if (!prod) {
      box.innerHTML = '<p>商品が見つかりませんでした。</p>';
      return;
    }

    const imgSrc =
      prod.image_url ||
      `https://placehold.co/600x600/F3E8DA/7A4E34?text=${encodeURIComponent(prod.title)}`;
    const soldOut = Number(prod.stock) <= 0;
    const tags = parseTags(prod.tags);
    const tagsHtml = tags.length
      ? `<div class="chana-tag-list" style="margin:6px 0 10px;">${tags.map((t) => `<span class="chana-tag-badge">#${escapeHtml(t)}</span>`).join('')}</div>`
      : '';

    box.innerHTML = `
      <div class="chana-item-detail__main-img">
        <img src="${escapeHtml(imgSrc)}" alt="${escapeHtml(prod.title)}">
      </div>
      <div>
        <div style="font-size:11px;letter-spacing:0.14em;color:var(--accent-caramel);font-weight:700;">
          ${escapeHtml(prod.category)}
        </div>
        <h1 class="chana-item-detail__title">${escapeHtml(prod.title)}</h1>
        ${tagsHtml}
        <p class="chana-item-detail__price">
          ${formatYen(prod.price)}
          ${
            prod.proper_price
              ? `<span style="font-size:13px;color:var(--ink-muted);text-decoration:line-through;margin-left:8px;">${formatYen(prod.proper_price)}</span>`
              : ''
          }
        </p>
        <p style="font-size:13px;font-weight:700;color:${soldOut ? '#a13838' : 'var(--accent-caramel)'};">
          ${soldOut ? 'SOLD OUT' : `在庫あり（残り ${prod.stock} 点）`}
        </p>
        <p style="line-height:1.8;">${escapeHtml(prod.description)}</p>
        <div style="display:flex;gap:8px;align-items:center;margin-top:16px;">
          <input id="detail-qty" class="chana-filter-input" type="number" min="1" max="${Math.max(1, prod.stock)}" value="1" style="width:90px;" aria-label="購入数量" ${soldOut ? 'disabled' : ''}>
          <button id="detail-add-cart" type="button" class="chana-primary-btn" ${soldOut ? 'disabled' : ''}>
            ${soldOut ? '売り切れ' : 'カートに入れる'}
          </button>
        </div>
      </div>
    `;

    const addBtn = document.getElementById('detail-add-cart');
    if (addBtn && !soldOut) {
      addBtn.addEventListener('click', () => {
        const qtyInput = document.getElementById('detail-qty');
        const qty = Math.max(
          1,
          Math.min(
            Number(prod.stock),
            Number(qtyInput ? qtyInput.value : 1) || 1,
          ),
        );
        addToCart(prod, qty);
      });
    }
  }

  function openItemDetailPage(productId) {
    const currentHash = window.location.hash || '#top';
    if (currentHash === '#sec-all-items') {
      lastProductReturnHash = '#sec-all-items';
      lastProductReturnLabel = '一覧へ戻る';
    } else if (currentHash === '#sec-popular-page') {
      lastProductReturnHash = '#sec-popular-page';
      lastProductReturnLabel = '人気一覧へ戻る';
    } else if (currentHash === '#sec-search-page') {
      lastProductReturnHash = '#sec-search-page';
      lastProductReturnLabel = '検索結果へ戻る';
    } else {
      lastProductReturnHash = '#top';
      lastProductReturnLabel = 'ホームへ戻る';
    }

    setDetailBackButton(lastProductReturnHash, lastProductReturnLabel);
    renderItemDetail(productId);

    if (window.location.hash === '#sec-item-detail') {
      jumpToSectionInstant('sec-item-detail');
      updateScrollTopButton();
    } else {
      history.replaceState(null, '', '#sec-item-detail');
      window.dispatchEvent(new HashChangeEvent('hashchange'));
      jumpToSectionInstant('sec-item-detail');
      updateScrollTopButton();
    }
  }

  function runSearch({ q = '', category = '', tag = '' }) {
    const labelEl = document.getElementById('chana-search-label');
    const gridEl = document.getElementById('chana-search-grid');
    const emptyEl = document.getElementById('chana-search-empty');

    const matches = allProducts.filter((p) => {
      const matchQ =
        !q ||
        String(p.title || '')
          .toLowerCase()
          .includes(q.toLowerCase()) ||
        String(p.tags || '')
          .toLowerCase()
          .includes(q.toLowerCase()) ||
        String(p.description || '')
          .toLowerCase()
          .includes(q.toLowerCase());
      const matchCat = !category || p.category === category;
      const matchTag = !tag || parseTags(p.tags).includes(tag);
      return matchQ && matchCat && matchTag;
    });

    if (labelEl) {
      if (category) {
        labelEl.textContent = `カテゴリ：${category}（${matches.length}件）`;
      } else if (tag) {
        labelEl.textContent = `タグ：#${tag}（${matches.length}件）`;
      } else {
        labelEl.textContent = `「${q}」の検索結果（${matches.length}件）`;
      }
    }
    if (gridEl) gridEl.innerHTML = matches.map(renderProductCard).join('');
    if (emptyEl) emptyEl.hidden = matches.length > 0;

    window.location.hash = 'sec-search-page';
  }

  function makeExcerpt(text, maxLen = NOTICE_EXCERPT_LEN) {
    const clean = String(text || '')
      .replace(/\s+/g, ' ')
      .trim();
    if (clean.length <= maxLen) return clean;
    return `${clean.slice(0, maxLen)}…`;
  }

  function renderNoticeItem(n) {
    const isImportant = Number(n.is_important) === 1;
    const badgeHtml = isImportant
      ? '<span class="chana-notice-badge--important">重要</span>'
      : '';
    return `
      <li class="chana-notice-item" data-notice-id="${n.id}" tabindex="0" role="button" aria-label="${escapeHtml(n.title)}の詳細を見る">
        <div class="chana-notice-item__top">
          <span class="chana-notice-list__date">${escapeHtml(n.published_date)}</span>
          ${badgeHtml}
          <span class="chana-notice-list__title">${escapeHtml(n.title)}</span>
        </div>
        <div class="chana-notice-list__excerpt">${escapeHtml(makeExcerpt(n.body))}</div>
      </li>
    `;
  }

  function renderNoticeDetail(noticeId) {
    const box = document.getElementById('chana-notice-detail-box');
    if (!box) return;

    const targetId = noticeId ?? activeNoticeId;
    const notice = allNotices.find((n) => Number(n.id) === Number(targetId));

    if (!notice) {
      box.innerHTML = `
        <p style="margin:0 0 12px;color:var(--ink-muted);">該当するお知らせが見つかりませんでした。</p>
        <a class="chana-sub-btn" href="#sec-notice-page">お知らせ一覧へ戻る</a>
      `;
      return;
    }

    const badgeHtml =
      Number(notice.is_important) === 1
        ? '<span class="chana-notice-badge--important">重要</span>'
        : '';

    box.innerHTML = `
      <div class="chana-notice-item__top" style="margin-bottom:8px;">
        <span class="chana-notice-list__date">${escapeHtml(notice.published_date)}</span>
        ${badgeHtml}
      </div>
      <h2 style="margin:0 0 14px;font-size:20px;line-height:1.45;color:var(--ink-espresso);">
        ${escapeHtml(notice.title)}
      </h2>
      <div style="font-size:14px;line-height:1.85;color:var(--ink-espresso);white-space:pre-line;">
        ${escapeHtml(notice.body)}
      </div>
    `;
  }

  function openNoticeDetailPage(noticeId) {
    activeNoticeId = Number(noticeId);
    renderNoticeDetail(activeNoticeId);
    if (window.location.hash === '#sec-notice-detail') {
      updateScrollTopButton();
    } else {
      window.location.hash = 'sec-notice-detail';
    }
  }

  function bindNoticeNavigation(container) {
    if (!container) return;
    container.querySelectorAll('.chana-notice-item').forEach((itemEl) => {
      const id = itemEl.getAttribute('data-notice-id');
      itemEl.addEventListener('click', () => {
        openNoticeDetailPage(id);
      });
      itemEl.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          openNoticeDetailPage(id);
        }
      });
    });
  }

  function renderCartPage() {
    const container = document.getElementById('cart-items-container');
    const totalEl = document.getElementById('cart-total-text');
    const submitBtn = document.getElementById('submit-order-btn');
    if (!container || !totalEl) return;

    if (cart.length === 0) {
      container.innerHTML =
        '<p style="color:var(--ink-muted);">カートに商品は入っていません。</p>';
      totalEl.textContent = '合計：¥0';
      if (submitBtn) submitBtn.disabled = true;
      return;
    }

    if (submitBtn) submitBtn.disabled = false;
    let total = 0;

    container.innerHTML = cart
      .map((item, idx) => {
        const sub = Number(item.price || 0) * Number(item.qty || 0);
        total += sub;
        return `
          <div class="chana-cart-row">
            <div>
              <div style="font-weight:700;">${escapeHtml(item.title)}</div>
              <div style="font-size:12px;color:var(--ink-muted);">${formatYen(item.price)} × ${item.qty} = ${formatYen(sub)}</div>
            </div>
            <div class="chana-qty-controls">
              <button type="button" class="btn-sm" data-qty-delta="-1" data-item-idx="${idx}" aria-label="数量を減らす">－</button>
              <span class="chana-qty-value">${item.qty}</span>
              <button type="button" class="btn-sm" data-qty-delta="1" data-item-idx="${idx}" aria-label="数量を増やす">＋</button>
              <button type="button" class="btn-sm btn-sm--danger" data-remove-idx="${idx}">削除</button>
            </div>
          </div>
        `;
      })
      .join('');

    totalEl.textContent = `合計：${formatYen(total)}`;

    container.querySelectorAll('[data-qty-delta]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.getAttribute('data-item-idx'));
        const delta = Number(btn.getAttribute('data-qty-delta'));
        updateCartItemQty(idx, delta);
      });
    });

    container.querySelectorAll('[data-remove-idx]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.getAttribute('data-remove-idx'));
        cart.splice(idx, 1);
        saveCart();
      });
    });
  }

  async function refreshProductsOnly() {
    const prodRes = await fetch('/api/products');
    const prodData = await prodRes.json();
    allProducts = prodData.products || [];
    renderHomeLists();
    applyAllFilters();
  }

  async function handleCheckoutQueryStatus() {
    const params = new URLSearchParams(window.location.search);
    const status = params.get('checkout');
    const orderId = params.get('order_id');
    const sessionId = params.get('session_id');
    const feedback = document.getElementById('order-feedback');
    if (!status) return;

    if (status === 'success' && orderId && sessionId) {
      try {
        const res = await fetch('/api/orders/confirm-checkout', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            order_id: Number(orderId),
            session_id: sessionId,
          }),
        });
        const data = await res.json();

        if (res.ok && data.paid) {
          cart = [];
          saveCart();
          await refreshProductsOnly();
          if (feedback) {
            feedback.style.color = 'var(--accent-deep)';
            feedback.textContent = `お支払いが完了し、ご注文が確定しました！（注文番号: #${orderId}）`;
          }
        } else if (feedback) {
          feedback.style.color = '#a13838';
          feedback.textContent =
            data.error ||
            'お支払いの完了を確認できませんでした。在庫は減算されていません。';
        }
      } catch (_) {
        if (feedback) {
          feedback.style.color = '#a13838';
          feedback.textContent = '決済完了の確認中に通信エラーが発生しました。';
        }
      }
      return;
    }

    if (status === 'cancel') {
      renderCartPage();
      if (feedback) {
        feedback.style.color = '#a13838';
        feedback.textContent = orderId
          ? `決済がキャンセルされました（注文番号: #${orderId}）。カートの内容は保持されています。`
          : '決済がキャンセルされました。カートの内容は保持されています。';
      }
    }
  }

  function updateScrollTopButton() {
    const btn = document.querySelector('.chana-scroll-top-btn');
    if (!btn) return;
    const doc = document.documentElement;
    const scrollableHeight = Math.max(0, doc.scrollHeight - window.innerHeight);
    const threshold = scrollableHeight / 3;
    const currentScrollY =
      window.scrollY || window.pageYOffset || doc.scrollTop || 0;

    if (scrollableHeight > 0 && currentScrollY >= threshold) {
      btn.classList.add('is-visible');
    } else {
      btn.classList.remove('is-visible');
    }
  }

  async function loadInitialData() {
    const [settingsRes, prodRes, noticeRes] = await Promise.all([
      fetch('/api/settings'),
      fetch('/api/products'),
      fetch('/api/notices'),
    ]);
    const settingsData = await settingsRes.json();
    const prodData = await prodRes.json();
    const noticeData = await noticeRes.json();

    applyDesignSettings(settingsData.settings || {});
    allProducts = prodData.products || [];
    renderHomeLists();
    applyAllFilters();
    renderCartPage();

    allNotices = Array.isArray(noticeData.notices) ? noticeData.notices : [];
    const homeNoticeList = document.getElementById('chana-notice-list');
    const allNoticeList = document.getElementById('chana-all-notice-list');

    if (homeNoticeList) {
      const importantFirst = [...allNotices].sort((a, b) => {
        const impDiff =
          Number(b.is_important || 0) - Number(a.is_important || 0);
        if (impDiff !== 0) return impDiff;
        return Number(b.id || 0) - Number(a.id || 0);
      });
      const topThree = importantFirst.slice(0, 3);
      homeNoticeList.innerHTML = topThree.length
        ? topThree.map(renderNoticeItem).join('')
        : '<li><span class="chana-notice-list__text">お知らせはありません。</span></li>';
      bindNoticeNavigation(homeNoticeList);
    }

    if (allNoticeList) {
      allNoticeList.innerHTML = allNotices.length
        ? allNotices.map(renderNoticeItem).join('')
        : '<li><span class="chana-notice-list__text">過去のお知らせはありません。</span></li>';
      bindNoticeNavigation(allNoticeList);
    }

    if (window.location.hash === '#sec-notice-detail') {
      renderNoticeDetail(activeNoticeId);
    }

    await handleCheckoutQueryStatus();
    updateScrollTopButton();
  }

  document.addEventListener('click', (e) => {
    const drawerToggle = document.getElementById('chana-drawer-toggle');
    if (drawerToggle && drawerToggle.checked) {
      if (
        e.target.closest('.chana-drawer-list a') ||
        !e.target.closest('.chana-drawer-wrap')
      ) {
        drawerToggle.checked = false;
      }
    }

    const itemLink = e.target.closest('[data-item-id]');
    if (itemLink) {
      e.preventDefault();
      openItemDetailPage(itemLink.getAttribute('data-item-id'));
      return;
    }

    const catBtn = e.target.closest('[data-category]');
    if (catBtn) {
      e.preventDefault();
      runSearch({ category: catBtn.getAttribute('data-category') });
      return;
    }

    const tagBtn = e.target.closest('[data-tag]');
    if (tagBtn) {
      e.preventDefault();
      runSearch({ tag: tagBtn.getAttribute('data-tag') });
    }
  });

  const searchForm = document.getElementById('chana-search-form');
  if (searchForm) {
    searchForm.addEventListener('submit', (e) => {
      e.preventDefault();
      const input = document.getElementById('chana-search-input');
      runSearch({ q: input ? input.value.trim() : '' });
    });
  }

  ['chana-filter-keyword', 'chana-filter-sort', 'chana-filter-instock'].forEach(
    (id) => {
      const el = document.getElementById(id);
      if (el) {
        el.addEventListener('input', applyAllFilters);
        el.addEventListener('change', applyAllFilters);
      }
    },
  );

  const resetBtn = document.getElementById('chana-filter-reset');
  if (resetBtn) {
    resetBtn.addEventListener('click', () => {
      document.getElementById('chana-filter-keyword').value = '';
      document.getElementById('chana-filter-sort').value = 'default';
      document.getElementById('chana-filter-instock').checked = false;
      applyAllFilters();
    });
  }

  const browseMoreBtn = document.getElementById('btn-browse-more');
  const viewCartBtn = document.getElementById('btn-view-cart');
  const popupBackdrop = document.getElementById('chana-popup-backdrop');

  if (browseMoreBtn) {
    browseMoreBtn.addEventListener('click', () => {
      closeAddedPopup();
      window.location.hash = 'sec-all-items';
    });
  }
  if (viewCartBtn) {
    viewCartBtn.addEventListener('click', () => {
      closeAddedPopup();
      renderCartPage();
      window.location.hash = 'sec-cart-page';
    });
  }
  if (popupBackdrop) {
    popupBackdrop.addEventListener('click', closeAddedPopup);
  }

  const checkoutForm = document.getElementById('checkout-form');
  if (checkoutForm) {
    checkoutForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const feedback = document.getElementById('order-feedback');
      const submitBtn = document.getElementById('submit-order-btn');
      const fd = new FormData(checkoutForm);
      const payload = {
        customer_name: fd.get('customer_name'),
        customer_email: fd.get('customer_email'),
        customer_address: fd.get('customer_address'),
        payment_method: fd.get('payment_method'),
        items: cart,
      };

      if (submitBtn) submitBtn.disabled = true;
      try {
        const res = await fetch('/api/orders', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        const data = await res.json();

        if (!res.ok) {
          if (feedback) {
            feedback.style.color = '#a13838';
            feedback.textContent = data.error || '注文に失敗しました';
          }
          if (submitBtn) submitBtn.disabled = false;
          return;
        }

        if (data.checkoutUrl) {
          if (feedback) {
            feedback.style.color = 'var(--accent-deep)';
            feedback.textContent = 'Stripeの決済画面へ移動しています…';
          }
          window.location.href = data.checkoutUrl;
          return;
        }

        cart = [];
        saveCart();
        checkoutForm.reset();
        await loadInitialData();

        if (feedback) {
          feedback.style.color = 'var(--accent-deep)';
          feedback.textContent = `ご注文ありがとうございます！（注文番号: #${data.order.id}）`;
        }
      } catch (_) {
        if (feedback) {
          feedback.style.color = '#a13838';
          feedback.textContent = '通信エラーが発生しました';
        }
        if (submitBtn) submitBtn.disabled = false;
      }
    });
  }

  function syncSubpageState() {
    const hash = window.location.hash || '';
    const sections = document.querySelectorAll('.chana-subpage-section');
    let active = false;

    sections.forEach((sec) => {
      const isMatch = hash && sec.id === hash.slice(1);
      sec.classList.toggle('is-active', isMatch);
      if (isMatch) active = true;
    });

    document.body.classList.toggle('is-subpage-active', active);
  }

  window.addEventListener('scroll', updateScrollTopButton, { passive: true });
  window.addEventListener('resize', updateScrollTopButton);
  window.addEventListener('hashchange', () => {
    syncSubpageState();
    if (window.location.hash === '#sec-notice-detail') {
      renderNoticeDetail(activeNoticeId);
    }
    setTimeout(updateScrollTopButton, 50);
  });

  syncSubpageState();
  renderCartBadge();
  loadInitialData();
})();
