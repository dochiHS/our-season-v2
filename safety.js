// 사진·사용자 신고와 사용자 차단. 공개 API: globalThis.OurSafety
(function (global) {
  'use strict';

  const S = global.OurSheets;
  const REASONS = [
    ['face', '알아볼 수 있는 사람 얼굴이 나왔어요'], ['sexual', '음란하거나 선정적이에요'], ['violence', '폭력적이거나 잔인해요'],
    ['hate', '욕설·혐오·괴롭힘이에요'], ['copyright', '다른 사람 사진을 가져왔어요'], ['wrong_place', '다른 장소 사진이에요'],
    ['spam', '광고나 도배예요'], ['other', '그 밖의 이유']
  ];
  let userId = null;
  let blocks = [];            // [{ blocked_id, blocked_nickname }]
  let reported = new Set();   // 내가 신고한 사진 id: 나에게만 숨긴다
  let loadVersion = 0;

  // 앱을 다시 열 때 숨긴 사진이 잠깐 보이지 않도록 목록을 기기에도 적어 둔다. 로그아웃하면 지운다.
  const CACHE_KEY = 'our-season-hidden';
  function remember() {
    try {
      if (userId) global.localStorage.setItem(CACHE_KEY, JSON.stringify({ blocks, reported: Array.from(reported) }));
      else global.localStorage.removeItem(CACHE_KEY);
    } catch (error) { /* 저장 공간을 못 쓰면 서버 목록만 쓴다 */ }
  }
  try {
    const cached = JSON.parse(global.localStorage.getItem(CACHE_KEY));
    if (cached && Array.isArray(cached.blocks) && Array.isArray(cached.reported)) { blocks = cached.blocks; reported = new Set(cached.reported); }
  } catch (error) { /* 처음이거나 읽을 수 없으면 비워 둔다 */ }

  function db() { return global.OurAuth && global.OurAuth.getClient(); }
  function isHidden(photoId, ownerId) {
    return reported.has(String(photoId)) || Boolean(ownerId && blocks.some(item => item.blocked_id === ownerId));
  }
  function refreshScreens() {
    if (global.App) global.App.loadApprovedPhotos();
    if (global.FreeRecords) global.FreeRecords.refresh();
  }

  async function load(user) {
    const version = ++loadVersion, before = blocks.length + reported.size;
    userId = user ? user.id : null;
    if (!user) { blocks = []; reported = new Set(); remember(); if (before) refreshScreens(); return; }
    const [blockResult, reportResult] = await Promise.all([
      db().from('season_blocks').select('blocked_id, blocked_nickname').order('created_at', { ascending: false }),
      db().from('season_reports').select('photo_id').eq('reporter_id', user.id)
    ]);
    if (version !== loadVersion) return;
    if (blockResult.error || reportResult.error) { console.error('차단 목록을 불러오지 못했습니다.', blockResult.error || reportResult.error); return; }
    blocks = blockResult.data || [];
    reported = new Set((reportResult.data || []).map(row => String(row.photo_id)));
    remember();
    if (before || blocks.length || reported.size) refreshScreens();
  }

  function openReport(photo, target) {
    return S.open(target === 'user' ? `${photo.nickname || '이 사용자'} 님 신고하기` : '사진 신고하기', (body, close, setBusy) => {
      const list = S.element('div', 'safety-reasons');
      REASONS.forEach(([value, text]) => {
        const label = S.element('label', 'safety-check');
        const input = document.createElement('input');
        input.type = 'radio'; input.name = 'report-reason'; input.value = value;
        label.append(input, S.element('span', '', text));
        list.appendChild(label);
      });
      const detail = S.element('textarea', 'safety-detail');
      detail.maxLength = 200; detail.rows = 2; detail.placeholder = '자세한 내용 (선택, 200자)'; detail.setAttribute('aria-label', '자세한 내용');
      const status = S.element('p', 'safety-status'); status.setAttribute('role', 'status');
      const submit = S.button('me-primary-button safety-wide', '신고하기');
      submit.disabled = true;
      list.addEventListener('change', () => { submit.disabled = false; });
      submit.addEventListener('click', async () => {
        const reason = list.querySelector('input:checked').value;
        submit.disabled = true; setBusy(true); status.textContent = '';
        const { error } = await db().from('season_reports').insert({ photo_id: photo.id, target, reason, detail: detail.value.trim() || null });
        setBusy(false);
        if (error && error.code !== '23505') { submit.disabled = false; status.textContent = '신고를 보내지 못했어요. 잠시 후 다시 시도해 주세요.'; return; }
        reported.add(String(photo.id)); remember();
        close(error ? 'duplicate' : 'sent');
      });
      body.append(list, detail, status, submit);
    });
  }

  function openBlock(photo) {
    const name = photo.nickname || '이 사용자';
    return S.open(`${name} 님을 차단할까요?`, (body, close, setBusy) => {
      const status = S.element('p', 'safety-status'); status.setAttribute('role', 'status');
      const submit = S.button('safety-danger safety-wide', '차단하기');
      submit.addEventListener('click', async () => {
        submit.disabled = true; setBusy(true); status.textContent = '';
        const row = { blocked_id: photo.userId, blocked_nickname: photo.nickname || '' };
        const { error } = await db().from('season_blocks').insert(row);
        setBusy(false);
        if (error && error.code !== '23505') { submit.disabled = false; status.textContent = '차단하지 못했어요. 잠시 후 다시 시도해 주세요.'; return; }
        if (!error) { blocks.unshift(row); remember(); }
        close(true);
      });
      body.append(S.element('p', '', '이 사람이 올린 사진이 나에게 보이지 않아요. 상대에게는 알리지 않고, 내 정보에서 언제든 풀 수 있어요.'), status, submit);
    });
  }

  // photo: { id, userId, nickname }
  async function openMenu(photo) {
    const mine = Boolean(userId && photo.userId === userId);
    const choice = await S.open(mine ? '내가 올린 사진' : '신고·차단', (body, close) => {
      if (mine) { body.appendChild(S.element('p', '', '내 사진은 내 정보의 ‘내가 올린 사진’에서 지울 수 있어요.')); return; }
      body.appendChild(S.button('safety-option', '이 사진 신고하기', () => close('photo')));
      if (photo.userId) {
        body.appendChild(S.button('safety-option', '이 사용자 신고하기', () => close('user')));
        body.appendChild(S.button('safety-option', '이 사용자 차단하기', () => close('block')));
      }
    });
    if (!choice) return;
    const user = await global.OurAuth.requireLogin('신고와 차단은 로그인한 뒤에 할 수 있어요.');
    if (!user) return;
    if (user.id === photo.userId) { await S.notice('내가 올린 사진이에요', '내 사진은 신고하거나 차단할 수 없어요.'); return; }
    if (choice === 'block') {
      if (!await openBlock(photo)) return;
      await S.notice('차단했어요', '이 사람의 사진은 이제 보이지 않아요.');
      refreshScreens();   // 화면이 바뀌면서 안내 창까지 닫히지 않게 마지막에 한다
      return;
    }
    const result = await openReport(photo, choice);
    if (!result) return;
    await S.notice(result === 'sent' ? '신고했어요' : '이미 신고한 사진이에요', '운영자가 확인하고 조치할게요. 그동안 이 사진은 나에게 보이지 않아요.');
    refreshScreens();
  }

  function menuButton(photo) {
    const node = S.button('safety-report-button', '신고·차단', event => { event.stopPropagation(); openMenu(photo); });
    node.setAttribute('aria-label', `${photo.nickname || '익명'} 님의 사진 신고·차단`);
    return node;
  }

  async function openBlockList() {
    const user = await global.OurAuth.requireLogin('차단 목록은 로그인한 뒤에 볼 수 있어요.');
    if (!user) return;
    await load(user);
    await S.open('차단한 사용자', body => {
      const render = () => {
        body.replaceChildren();
        if (!blocks.length) { body.appendChild(S.element('p', '', '차단한 사용자가 없어요.')); return; }
        blocks.forEach(item => {
          const row = S.element('div', 'safety-block-row');
          const undo = S.button('me-text-button', '차단 풀기', async () => {
            undo.disabled = true;
            const { error } = await db().from('season_blocks').delete().eq('blocked_id', item.blocked_id).eq('blocker_id', userId);
            if (error) { undo.disabled = false; undo.textContent = '다시 시도'; return; }
            blocks = blocks.filter(other => other !== item);
            remember(); render(); refreshScreens();
          });
          row.append(S.element('span', '', item.blocked_nickname || '이름 없는 사용자'), undo);
          body.appendChild(row);
        });
      };
      render();
    });
  }

  let loadedFor;
  function syncUser(user) {
    const id = user ? user.id : null;
    if (loadedFor === id) return;
    loadedFor = id;
    load(user).catch(error => console.error('차단 목록을 불러오지 못했습니다.', error));
  }
  global.addEventListener('authchange', event => {
    const user = event.detail && event.detail.user || null;
    global.setTimeout(() => syncUser(user), 0);   // 인증 콜백 안에서 바로 서버를 부르면 멈출 수 있어 한 박자 늦춘다
  });
  // 첫 로그인 신호는 이 파일이 준비되기 전에 지나갈 수 있어 한 번 직접 확인한다.
  // 서버에 묻는 getUser 대신 기기에 저장된 세션을 본다. 연결이 끊겼을 때 로그아웃으로 착각해 숨김 목록을 지우지 않기 위해서다.
  const initialClient = db();
  if (initialClient) initialClient.auth.getSession().then(({ data, error }) => {
    if (!error && loadedFor === undefined) syncUser(data && data.session && data.session.user || null);
  }).catch(() => {});
  document.addEventListener('click', event => {
    const target = event.target instanceof Element && event.target.closest('[data-open-blocks]');
    if (target) { event.preventDefault(); openBlockList(); }
  });

  global.OurSafety = Object.freeze({ isHidden, menuButton });
})(globalThis);
