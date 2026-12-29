// 보관함: 가고 싶은 명소를 이 기기에 저장한다. 로그인은 필요 없다.
(function (global) {
  'use strict';

  const KEY = 'our-season-saved-spots';
  const body = document.getElementById('saved-body');
  const toggle = document.getElementById('btn-save-spot');
  const SEASONS = ['spring', 'summer', 'autumn', 'winter'];

  function read() {
    try { const value = JSON.parse(global.localStorage.getItem(KEY)); return Array.isArray(value) ? value.filter(id => typeof id === 'string') : []; }
    catch (error) { return []; }
  }
  function currentSpotId() {
    const match = /^#\/spot\/([^/?]+)$/.exec(global.location.hash);
    return match ? decodeURIComponent(match[1]) : null;
  }
  function syncToggle() {
    if (!toggle) return;
    const saved = read().includes(currentSpotId());
    toggle.setAttribute('aria-pressed', String(saved));
    toggle.setAttribute('aria-label', saved ? '보관함에서 빼기' : '보관함에 저장');
  }
  function pictureOf(spot) {
    const photos = global.App && global.App.state.approvedPhotos || [];
    const own = photos.find(photo => photo.spotId === spot.id);
    if (own) return own.dataUrl;
    const now = global.SpotData.getCurrentSeason();
    for (const season of [now, ...SEASONS.filter(item => item !== now)]) {
      const reference = global.ReferencePhotos.getReferencePhotos(spot.id, season)[0];
      if (reference) return reference.thumb;
    }
    return '';
  }
  function text(className, value) { const node = document.createElement('span'); if (className) node.className = className; node.textContent = value; return node; }
  function render() {
    if (!body) return;
    const spots = read().map(id => global.SpotData.getSpotById(id)).filter(Boolean);
    body.replaceChildren();
    if (!spots.length) {
      const card = document.createElement('div'); card.className = 'me-body';
      card.innerHTML = '<div class="me-card"><div class="me-auth"><p class="me-auth-hello">아직 담아 둔 명소가 없어요<span class="home-auth-login-hint">명소 화면 오른쪽 위 책갈피를 누르면 여기에 모여요</span></p><a class="me-text-button" href="#/spots">명소 둘러보기</a></div></div>';
      body.appendChild(card);
      return;
    }
    const list = document.createElement('div'); list.className = 'spot-list';
    spots.forEach(spot => {
      const card = document.createElement('button'); card.type = 'button'; card.className = 'spot-list-card'; card.setAttribute('aria-label', `${spot.name} 명소 화면 보기`);
      const thumb = document.createElement('span'), picture = pictureOf(spot);
      thumb.className = `spot-list-thumbnail${picture ? '' : ' is-empty photo-placeholder'}`;
      if (picture) { const image = document.createElement('img'); image.src = picture; image.alt = ''; image.loading = 'lazy'; thumb.appendChild(image); }
      const info = document.createElement('span'); info.className = 'spot-list-card-body';
      info.append(text('spot-list-card-name', spot.name), text('saved-spot-place', spot.address || ''));
      card.append(thumb, info);
      card.addEventListener('click', () => { global.location.hash = `#/spot/${encodeURIComponent(spot.id)}`; });
      list.appendChild(card);
    });
    body.appendChild(list);
  }
  function sync() { syncToggle(); if (global.location.hash === '#/saved') render(); }

  if (toggle) toggle.addEventListener('click', () => {
    const id = currentSpotId(); if (!id) return;
    const saved = read(), next = saved.includes(id) ? saved.filter(item => item !== id) : [id, ...saved];
    try { global.localStorage.setItem(KEY, JSON.stringify(next)); }
    catch (error) { if (global.OurSheets) global.OurSheets.notice('저장하지 못했어요', '이 브라우저에서는 저장 공간을 쓸 수 없어요.'); }
    syncToggle();
  });
  // screens.js는 pushState로 화면을 바꾸므로 hashchange만으로는 부족하다. 화면이 보이고 숨는 순간에 맞춘다.
  ['detail-screen', 'saved-screen', 'detail-page-title'].forEach(id => {
    const node = document.getElementById(id);
    if (node) new MutationObserver(sync).observe(node, { attributes: true, attributeFilter: ['hidden'], childList: true, characterData: true, subtree: id === 'detail-page-title' });
  });
  global.addEventListener('hashchange', sync);
  global.addEventListener('spotstatechange', sync);
  sync();
})(globalThis);
