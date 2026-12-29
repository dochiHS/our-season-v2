// 약관 동의, 새 비밀번호 정하기, 탈퇴. 공개 API: globalThis.OurAccount
(function (global) {
  'use strict';

  const S = global.OurSheets;
  const VERSION = global.APP_INFO.TERMS_VERSION;

  function db() { return global.OurAuth && global.OurAuth.getClient(); }
  function hasAgreed(user) { return Boolean(user && user.user_metadata && user.user_metadata.terms_version === VERSION); }
  function link(href, text) {
    const node = S.element('a', '', text);
    node.href = href; node.target = '_blank'; node.rel = 'noopener';
    return node;
  }
  function checkRow(text) {
    const label = S.element('label', 'safety-check');
    const input = document.createElement('input');
    input.type = 'checkbox';
    label.append(input, S.element('span', '', text));
    return { label, input };
  }
  function statusLine() {
    const node = S.element('p', 'safety-status');
    node.setAttribute('role', 'status');
    return node;
  }

  // 사진을 올리기 전에 한 번 동의를 받는다. 동의한 버전과 시각은 회원 정보에 저장된다.
  let pendingTerms = null;
  function ensureTerms(user) {
    if (hasAgreed(user)) return Promise.resolve(true);
    if (!pendingTerms) pendingTerms = askTerms().finally(() => { pendingTerms = null; });
    return pendingTerms;
  }
  async function askTerms() {
    const agreed = await S.open('사진을 올리기 전에', (body, close, setBusy) => {
      const rules = S.element('ul', 'safety-list');
      ['직접 찍은 사진만 올려 주세요.', '알아볼 수 있는 다른 사람 얼굴, 음란·폭력·혐오 사진은 올릴 수 없어요.', '규칙을 어긴 사진은 지우고, 반복하면 올리기를 막습니다.']
        .forEach(text => rules.appendChild(S.element('li', '', text)));
      const links = S.element('p', 'safety-links');
      links.append(link('terms.html', '이용약관'), link('privacy.html', '개인정보처리방침'));
      const terms = checkRow('만 14세 이상이고, 이용약관에 동의합니다. (필수)');
      const privacy = checkRow('개인정보처리방침에 적힌 수집·이용에 동의합니다. (필수)');
      const status = statusLine();
      const submit = S.button('me-primary-button safety-wide', '동의하고 계속하기');
      const sync = () => { submit.disabled = !(terms.input.checked && privacy.input.checked); };
      terms.input.addEventListener('change', sync); privacy.input.addEventListener('change', sync); sync();
      submit.addEventListener('click', async () => {
        submit.disabled = true; setBusy(true); status.textContent = '';
        try {
          const result = await db().auth.updateUser({ data: { terms_version: VERSION, terms_agreed_at: new Date().toISOString() } });
          if (result.error) throw result.error;
          setBusy(false); close(true);
        } catch (error) { setBusy(false); sync(); status.textContent = '동의를 저장하지 못했어요. 잠시 후 다시 시도해 주세요.'; }
      });
      body.append(rules, links, terms.label, privacy.label, status, submit);
    });
    return agreed === true;
  }

  // 로그인과 약관 동의를 한 번에 확인한다. 둘 중 하나라도 안 되면 null.
  async function requireUploader() {
    const user = await global.OurAuth.requireLogin();
    return user && await ensureTerms(user) ? user : null;
  }

  function openNewPassword() {
    return S.open('새 비밀번호 정하기', (body, close, setBusy) => {
      const form = S.element('form', 'auth-form');
      form.noValidate = true;
      const field = (id, text) => {
        const label = S.element('label', 'auth-field-label', text); label.htmlFor = id;
        const input = S.element('input', 'auth-input'); input.id = id; input.type = 'password'; input.autocomplete = 'new-password';
        form.append(label, input);
        return input;
      };
      const first = field('new-password', '새 비밀번호 (6자 이상)'), second = field('new-password-confirm', '한 번 더 입력');
      const status = statusLine();
      const submit = S.element('button', 'me-primary-button safety-wide', '비밀번호 바꾸기'); submit.type = 'submit';
      form.append(status, submit);
      form.addEventListener('submit', async event => {
        event.preventDefault();
        if (first.value.length < 6) { status.textContent = '비밀번호는 6자 이상이어야 해요.'; return; }
        if (first.value !== second.value) { status.textContent = '비밀번호가 서로 달라요.'; return; }
        submit.disabled = true; setBusy(true); status.textContent = '';
        try {
          const result = await db().auth.updateUser({ password: first.value });
          if (result.error) throw result.error;
          setBusy(false); close(true);
        } catch (error) {
          setBusy(false); submit.disabled = false;
          status.textContent = /different from the old/i.test(String(error && error.message)) ? '전에 쓰던 비밀번호와 다르게 정해 주세요.' : '바꾸지 못했어요. 잠시 후 다시 해 보고, 계속 안 되면 비밀번호 찾기를 처음부터 다시 해 주세요.';
        }
      });
      body.appendChild(form);
    }).then(done => done ? S.notice('비밀번호를 바꿨어요', '이제 새 비밀번호로 로그인할 수 있어요.') : null);
  }

  // 파일을 먼저 지우고 계정을 지운다. 서버 준비가 안 됐으면 첫 단계에서 멈춰 아무것도 지우지 않는다.
  async function deleteAccount() {
    const client = db();
    const files = await client.rpc('my_photo_files');
    if (files.error) throw files.error;
    const names = files.data || [];
    for (let start = 0; start < names.length; start += 100) {
      const removed = await client.storage.from('season-photos').remove(names.slice(start, start + 100));
      if (removed.error) throw removed.error;
    }
    const result = await client.rpc('delete_my_account');
    if (result.error) throw result.error;
    await client.auth.signOut({ scope: 'local' }).catch(() => {});
  }

  async function openDelete() {
    const user = await global.OurAuth.requireLogin('탈퇴하려면 지울 계정으로 로그인해 주세요.');
    if (!user) return false;
    const done = await S.open('탈퇴하기', (body, close, setBusy) => {
      const list = S.element('ul', 'safety-list');
      ['로그인 계정과 닉네임', '올린 사진 전부(공개 중인 사진 포함)', '신고·차단 기록'].forEach(text => list.appendChild(S.element('li', '', text)));
      const confirm = checkRow('지우면 되돌릴 수 없다는 것을 확인했어요.');
      const status = statusLine();
      const submit = S.button('safety-danger safety-wide', '탈퇴하고 모두 지우기');
      submit.disabled = true;
      confirm.input.addEventListener('change', () => { submit.disabled = !confirm.input.checked; });
      submit.addEventListener('click', async () => {
        submit.disabled = true; confirm.input.disabled = true; setBusy(true); status.textContent = '지우고 있어요. 창을 닫지 말아 주세요.';
        try { await deleteAccount(); setBusy(false); close(true); }
        catch (error) {
          console.error('탈퇴하지 못했습니다.', error);
          setBusy(false); submit.disabled = false; confirm.input.disabled = false;
          status.textContent = '탈퇴를 끝내지 못했어요. 잠시 후 다시 눌러 주세요.';
        }
      });
      body.append(S.element('p', '', `${user.email || '이 계정'}에서 아래 내용이 바로 지워져요.`), list, confirm.label, status, submit);
    });
    if (!done) return false;
    if (global.App) global.App.loadApprovedPhotos();
    if (global.FreeRecords) global.FreeRecords.refresh();
    await S.notice('탈퇴했어요', '계정과 올린 사진을 모두 지웠습니다. 그동안 함께해 주셔서 고맙습니다.');
    return true;
  }

  let passwordOpen = false;
  global.addEventListener('passwordrecovery', () => {
    if (passwordOpen) return;   // 인증 라이브러리가 같은 신호를 두 번 보낼 때가 있다
    passwordOpen = true;
    openNewPassword().finally(() => { passwordOpen = false; });
  });
  document.addEventListener('click', event => {
    const target = event.target instanceof Element && event.target.closest('[data-delete-account]');
    if (target) { event.preventDefault(); openDelete(); }
  });

  global.OurAccount = Object.freeze({ ensureTerms, requireUploader, openDelete });
})(globalThis);
