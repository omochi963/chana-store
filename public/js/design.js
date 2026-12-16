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
    const cartStyle = document.getElementById('design-cart-style').value;
    const searchStyle = document.getElementById('design-search-style').value;
    const btnSize = Math.max(
      24,
      Number(document.getElementById('design-icon-btn-size').value) || 36,
    );
    const iconSize = Math.max(
      12,
      Number(document.getElementById('design-icon-size').value) || 18,
    );

    const cartBtn = document.getElementById('preview-cart-btn');
    const searchBtn = document.getElementById('preview-search-btn');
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
    }
    if (searchSvg) {
      searchSvg.setAttribute('width', String(iconSize));
      searchSvg.setAttribute('height', String(iconSize));
      searchSvg.innerHTML = SEARCH_SVGS[searchStyle] || SEARCH_SVGS.loupe;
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

  function bindFileUpload(fileId, urlId, previewId) {
    const fileEl = document.getElementById(fileId);
    const urlEl = document.getElementById(urlId);
    const previewEl = document.getElementById(previewId);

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

    document.getElementById('design-logo-url').value = s.logo_url;
    document.getElementById('design-header-img-url').value = s.header_image_url;
    document.getElementById('design-banner-url').value = s.banner_url;
    document.getElementById('design-banner-text').value = s.banner_text;
    document.getElementById('design-cart-style').value = s.cart_icon_style;
    document.getElementById('design-search-style').value = s.search_icon_style;
    document.getElementById('design-icon-btn-size').value = s.icon_btn_size;
    document.getElementById('design-icon-size').value = s.icon_size;
    document.getElementById('design-header-padding-v').value =
      s.header_padding_v;
    document.getElementById('design-logo-desktop').value = s.logo_desktop;
    document.getElementById('design-banner-height-desktop').value =
      s.banner_height_desktop;
    document.getElementById('design-banner-height-mobile').value =
      s.banner_height_mobile;
    document.getElementById('design-main-max-width').value = s.main_max_width;
    document.getElementById('design-section-gap').value = s.section_gap;

    updatePreview(document.getElementById('design-logo-preview'), s.logo_url);
    updatePreview(
      document.getElementById('design-header-img-preview'),
      s.header_image_url,
    );
    updatePreview(
      document.getElementById('design-banner-preview'),
      s.banner_url,
    );
    updateIconPreview();
  }

  bindFileUpload('design-logo-file', 'design-logo-url', 'design-logo-preview');
  bindFileUpload(
    'design-header-img-file',
    'design-header-img-url',
    'design-header-img-preview',
  );
  bindFileUpload(
    'design-banner-file',
    'design-banner-url',
    'design-banner-preview',
  );

  document.getElementById('design-logo-clear').addEventListener('click', () => {
    document.getElementById('design-logo-file').value = '';
    document.getElementById('design-logo-url').value = '';
    updatePreview(document.getElementById('design-logo-preview'), '');
  });

  document
    .getElementById('design-header-img-clear')
    .addEventListener('click', () => {
      document.getElementById('design-header-img-file').value = '';
      document.getElementById('design-header-img-url').value = '';
      updatePreview(document.getElementById('design-header-img-preview'), '');
    });

  [
    'design-cart-style',
    'design-search-style',
    'design-icon-btn-size',
    'design-icon-size',
  ].forEach((id) => {
    document.getElementById(id).addEventListener('input', updateIconPreview);
    document.getElementById(id).addEventListener('change', updateIconPreview);
  });

  document
    .getElementById('design-form')
    .addEventListener('submit', async (e) => {
      e.preventDefault();
      const payload = {
        logo_url: document.getElementById('design-logo-url').value,
        header_image_url: document.getElementById('design-header-img-url')
          .value,
        banner_url: document.getElementById('design-banner-url').value,
        banner_text: document.getElementById('design-banner-text').value,
        cart_icon_style: document.getElementById('design-cart-style').value,
        search_icon_style: document.getElementById('design-search-style').value,
        icon_btn_size: document.getElementById('design-icon-btn-size').value,
        icon_size: document.getElementById('design-icon-size').value,
        header_padding_v: document.getElementById('design-header-padding-v')
          .value,
        logo_desktop: document.getElementById('design-logo-desktop').value,
        banner_height_desktop: document.getElementById(
          'design-banner-height-desktop',
        ).value,
        banner_height_mobile: document.getElementById(
          'design-banner-height-mobile',
        ).value,
        main_max_width: document.getElementById('design-main-max-width').value,
        section_gap: document.getElementById('design-section-gap').value,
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

  loadDesignSettings();
})();
