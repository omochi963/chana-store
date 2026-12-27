(function () {
  const DEFAULTS = {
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

  function getEl(...ids) {
    for (const id of ids) {
      const el = document.getElementById(id);
      if (el) return el;
    }
    return null;
  }

  function setVal(value, ...ids) {
    const el = getEl(...ids);
    if (el) el.value = value ?? '';
  }

  function getVal(fallback, ...ids) {
    const el = getEl(...ids);
    return el ? el.value : fallback;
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

  function updateIconPreview() {
    const cartStyle = getVal('cart', 'design-cart-style');
    const searchStyle = getVal('loupe', 'design-search-style');
    const btnSize = Math.max(
      24,
      Number(getVal('36', 'design-icon-btn-size')) || 36,
    );
    const iconSize = Math.max(
      12,
      Number(getVal('18', 'design-icon-size')) || 18,
    );

    const cartBtn = getEl('preview-cart-btn', 'design-cart-preview');
    const searchBtn = getEl('preview-search-btn', 'design-search-preview');
    const cartSvg = document.getElementById('preview-cart-svg');
    const searchSvg = document.getElementById('preview-search-svg');

    if (cartBtn) {
      cartBtn.style.width = `${btnSize}px`;
      cartBtn.style.height = `${btnSize}px`;
    }
    if (searchBtn) {
      searchBtn.style.width = `${btnSize}px`;
      searchBtn.style.height = `${btnSize}px`;
    }

    if (cartSvg) {
      cartSvg.setAttribute('width', String(iconSize));
      cartSvg.setAttribute('height', String(iconSize));
      cartSvg.innerHTML = CART_SVGS[cartStyle] || CART_SVGS.cart;
    } else if (cartBtn) {
      cartBtn.innerHTML = `<svg viewBox="0 0 24 24" width="${iconSize}" height="${iconSize}" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${CART_SVGS[cartStyle] || CART_SVGS.cart}</svg>`;
    }

    if (searchSvg) {
      searchSvg.setAttribute('width', String(iconSize));
      searchSvg.setAttribute('height', String(iconSize));
      searchSvg.innerHTML = SEARCH_SVGS[searchStyle] || SEARCH_SVGS.loupe;
    } else if (searchBtn) {
      searchBtn.innerHTML = `<svg viewBox="0 0 24 24" width="${iconSize}" height="${iconSize}" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${SEARCH_SVGS[searchStyle] || SEARCH_SVGS.loupe}</svg>`;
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

  function bindFileUpload(fileIds, urlIds, previewIds) {
    const fileEl = getEl(...fileIds);
    const urlEl = getEl(...urlIds);
    const previewEl = getEl(...previewIds);

    if (fileEl) {
      fileEl.addEventListener('change', async (e) => {
        const file = e.target.files && e.target.files[0];
        if (!file) return;
        try {
          const url = await uploadImageFile(file);
          if (urlEl) urlEl.value = url;
          updatePreview(previewEl, url);
        } catch (err) {
          alert(err.message);
        }
      });
    }

    if (urlEl) {
      urlEl.addEventListener('input', (e) => {
        updatePreview(previewEl, e.target.value);
      });
    }
  }

  async function loadDesignSettings() {
    const res = await fetch('/api/settings');
    const data = await res.json();
    const s = { ...DEFAULTS, ...(data.settings || {}) };

    setVal(s.logo_url, 'design-logo-url');
    setVal(s.header_image_url, 'design-header-img-url', 'design-header-url');
    setVal(s.banner_url, 'design-banner-url');
    setVal(s.banner_text, 'design-banner-text');
    setVal(s.cart_icon_style, 'design-cart-style');
    setVal(s.search_icon_style, 'design-search-style');
    setVal(s.icon_btn_size, 'design-icon-btn-size');
    setVal(s.icon_size, 'design-icon-size');
    setVal(s.header_padding_v, 'design-header-padding-v');
    setVal(s.logo_desktop, 'design-logo-desktop');
    setVal(s.banner_height_desktop, 'design-banner-height-desktop');
    setVal(s.banner_height_mobile, 'design-banner-height-mobile');
    setVal(s.main_max_width, 'design-main-max-width');
    setVal(s.section_gap, 'design-section-gap');

    updatePreview(getEl('design-logo-preview'), s.logo_url);
    updatePreview(
      getEl('design-header-img-preview', 'design-header-preview'),
      s.header_image_url,
    );
    updatePreview(getEl('design-banner-preview'), s.banner_url);
    updateIconPreview();
  }

  bindFileUpload(
    ['design-logo-file'],
    ['design-logo-url'],
    ['design-logo-preview'],
  );
  bindFileUpload(
    ['design-header-img-file', 'design-header-file'],
    ['design-header-img-url', 'design-header-url'],
    ['design-header-img-preview', 'design-header-preview'],
  );
  bindFileUpload(
    ['design-banner-file'],
    ['design-banner-url'],
    ['design-banner-preview'],
  );

  const logoClearBtn = getEl('design-logo-clear');
  if (logoClearBtn) {
    logoClearBtn.addEventListener('click', () => {
      const fileEl = getEl('design-logo-file');
      const urlEl = getEl('design-logo-url');
      if (fileEl) fileEl.value = '';
      if (urlEl) urlEl.value = '';
      updatePreview(getEl('design-logo-preview'), '');
    });
  }

  const headerClearBtn = getEl(
    'design-header-img-clear',
    'design-header-clear',
  );
  if (headerClearBtn) {
    headerClearBtn.addEventListener('click', () => {
      const fileEl = getEl('design-header-img-file', 'design-header-file');
      const urlEl = getEl('design-header-img-url', 'design-header-url');
      if (fileEl) fileEl.value = '';
      if (urlEl) urlEl.value = '';
      updatePreview(
        getEl('design-header-img-preview', 'design-header-preview'),
        '',
      );
    });
  }

  [
    'design-cart-style',
    'design-search-style',
    'design-icon-btn-size',
    'design-icon-size',
  ].forEach((id) => {
    const el = document.getElementById(id);
    if (!el) return;
    el.addEventListener('input', updateIconPreview);
    el.addEventListener('change', updateIconPreview);
  });

  const form = document.getElementById('design-form');
  if (form) {
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const payload = {
        logo_url: getVal('', 'design-logo-url'),
        header_image_url: getVal(
          '',
          'design-header-img-url',
          'design-header-url',
        ),
        banner_url: getVal('', 'design-banner-url'),
        banner_text: getVal('', 'design-banner-text'),
        cart_icon_style: getVal('cart', 'design-cart-style'),
        search_icon_style: getVal('loupe', 'design-search-style'),
        icon_btn_size: getVal('36', 'design-icon-btn-size'),
        icon_size: getVal('18', 'design-icon-size'),
        header_padding_v: getVal('8', 'design-header-padding-v'),
        logo_desktop: getVal('66', 'design-logo-desktop'),
        banner_height_desktop: getVal('320', 'design-banner-height-desktop'),
        banner_height_mobile: getVal('200', 'design-banner-height-mobile'),
        main_max_width: getVal('1120', 'design-main-max-width'),
        section_gap: getVal('34', 'design-section-gap'),
      };

      const res = await fetch('/api/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });

      if (!res.ok) {
        alert('デザイン設定の保存に失敗しました');
        return;
      }
      alert(
        'デザイン設定を保存しました！ストア画面を再読み込みすると反映されます。',
      );
    });
  }

  loadDesignSettings();
})();
