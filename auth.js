(function (global) {
  'use strict';

  const AUTH_STORAGE_KEY = 'our-season-user-auth';
  let client = null;
  let authModal = null;
  let pendingLogin = null;
  let busy = false;
  let statusNode = null;

  const sdk = global.supabase;

  function notifyAuthChange(event, session) {
    const detail = { event, session: session || null, user: session && session.user || null };
    let authEvent;
    if (typeof global.CustomEvent === 'function') authEvent = new CustomEvent('authchange', { detail });
    else {
      authEvent = document.createEvent('CustomEvent');
      authEvent.initCustomEvent('authchange', false, false, detail);
    }
    global.dispatchEvent(authEvent);
  }

  const RETURN_KEY = 'our-season-oauth-return';
  function restoreAfterOAuth(event) {
    if (event !== 'SIGNED_IN' && event !== 'PASSWORD_RECOVERY') return;
    let back = null;
    try { back = global.sessionStorage.getItem(RETURN_KEY); global.sessionStorage.removeItem(RETURN_KEY); } catch (error) { back = null; }
    const params = new URLSearchParams(global.location.search);
    if (params.has('code') || params.has('error')) {
      params.delete('code'); params.delete('error'); params.delete('error_description'); params.delete('error_code');
      const query = params.toString();
      global.history.replaceState(global.history.state, '', `${global.location.pathname}${query ? `?${query}` : ''}${back || global.location.hash || '#/'}`);
      if (back && back !== '#/') global.dispatchEvent(new HashChangeEvent('hashchange'));
    }
  }

  function getClient() {
    if (client) return client;
    const config = global.SUPABASE_CONFIG;
    if (!config || !config.SUPABASE_URL || !config.SUPABASE_ANON_KEY || !sdk || typeof sdk.createClient !== 'function') return null;
    client = sdk.createClient(config.SUPABASE_URL, config.SUPABASE_ANON_KEY, {
      auth: { storageKey: AUTH_STORAGE_KEY, persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, flowType: 'pkce' }
    });
    if (client.auth && typeof client.auth.onAuthStateChange === 'function') {
      client.auth.onAuthStateChange((event, session) => {
        notifyAuthChange(event, session); restoreAfterOAuth(event);
        if (event === 'PASSWORD_RECOVERY') global.setTimeout(() => global.dispatchEvent(new Event('passwordrecovery')), 0);
      });
    }
    return client;
  }

  async function getUser() {
    const db = getClient();
    if (!db || !db.auth || typeof db.auth.getUser !== 'function') return null;
    try {
      const result = await db.auth.getUser();
      return result && !result.error && result.data ? result.data.user || null : null;
    } catch (error) {
      return null;
    }
  }

  function setStatus(message, isError) {
    if (!statusNode) return;
    statusNode.textContent = message || '';
    statusNode.hidden = !message;
    statusNode.classList.toggle('is-error', Boolean(isError));
  }

  function closeModal(user) {
    if (authModal) authModal.classList.remove('open');
    const resolve = pendingLogin;
    pendingLogin = null;
    if (!resolve) return;
    let done = false;
    const finish = () => { if (done) return; done = true; global.removeEventListener('popstate', finish); resolve(user || null); };
    global.addEventListener('popstate', finish);
    global.setTimeout(finish, 400);
  }

  function makeModal() {
    if (authModal) return authModal;
    authModal = document.createElement('div');
    authModal.id = 'auth-modal';
    authModal.className = 'modal-overlay auth-modal';
    authModal.setAttribute('role', 'dialog');
    authModal.setAttribute('aria-modal', 'true');
    authModal.setAttribute('aria-labelledby', 'auth-title');
    authModal.innerHTML = `
      <div class="modal-sheet auth-sheet">
        <div class="sheet-header auth-sheet-header">
          <h2 id="auth-title" class="sheet-title">로그인</h2>
          <button class="btn-close-modal auth-close" type="button" aria-label="닫기">×</button>
        </div>
        <div class="auth-brand"><img class="brand-logo brand-logo-lg" src="logo-mark.png" alt="" aria-hidden="true"><p class="auth-brand-name">그 자리, 그 계절</p><p class="auth-brand-sub">KOREA · PHOTO ARCHIVE</p></div>
        <p class="auth-intro">사진을 올리려면 로그인이 필요해요. 사진 보기는 로그인 없이 할 수 있어요.</p>
        <div class="auth-tabs" role="tablist" aria-label="로그인 방법">
          <button class="auth-tab is-active" type="button" role="tab" aria-selected="true" data-auth-mode="login">로그인</button>
          <button class="auth-tab" type="button" role="tab" aria-selected="false" data-auth-mode="signup">가입하기</button>
        </div>
        <form class="auth-form" novalidate>
          <label class="auth-field-label" for="auth-email">이메일</label>
          <input class="auth-input" id="auth-email" name="email" type="email" autocomplete="email" required placeholder="이메일 주소">
          <label class="auth-field-label" for="auth-password">비밀번호</label>
          <input class="auth-input" id="auth-password" name="password" type="password" autocomplete="current-password" required minlength="6" placeholder="6자 이상">
          <div class="auth-confirm-group" hidden>
            <label class="auth-field-label" for="auth-password-confirm">비밀번호 확인</label>
            <input class="auth-input" id="auth-password-confirm" name="password-confirm" type="password" autocomplete="new-password" minlength="6" placeholder="비밀번호를 다시 입력해 주세요">
            <label class="auth-field-label" for="auth-nickname">닉네임 (1~20자)</label>
            <input class="auth-input" id="auth-nickname" name="nickname" type="text" maxlength="20" autocomplete="nickname" placeholder="사진에 함께 표시돼요">
          </div>
          <p class="auth-status" role="status" aria-live="polite" hidden></p>
          <button class="btn-submit-upload auth-submit" type="submit">로그인</button>
          <button class="auth-forgot" type="button">비밀번호를 잊었어요</button>
        </form>
        <form class="auth-form auth-code-form" novalidate>
          <p class="auth-code-guide"><b class="auth-code-email"></b> <span class="auth-code-sent"></span> 휴대폰에서 메일을 봐도 되니, 번호를 여기에 적어 주세요.</p>
          <label class="auth-field-label" for="auth-code">인증번호</label>
          <input class="auth-input auth-code-input" id="auth-code" name="code" type="text" inputmode="numeric" autocomplete="one-time-code" maxlength="12" placeholder="메일에 적힌 숫자">
          <p class="auth-status auth-code-status" role="status" aria-live="polite" hidden></p>
          <button class="btn-submit-upload auth-submit auth-code-submit" type="submit">확인하고 로그인</button>
          <button class="auth-forgot auth-code-resend" type="button">인증번호 다시 받기</button>
          <button class="auth-forgot auth-code-back" type="button">다른 이메일로 하기</button>
        </form>
        <div class="auth-social" aria-label="간편 로그인" hidden>
          <p class="auth-social-label"><span>또는 간편하게</span></p>
          <button class="auth-social-button auth-social-kakao" type="button" data-oauth="kakao" hidden>카카오로 시작하기</button>
          <button class="auth-social-button auth-social-naver" type="button" data-oauth="custom:naver" hidden>네이버로 시작하기</button>
          <button class="auth-social-button auth-social-google" type="button" data-oauth="google" hidden>구글로 시작하기</button>
        </div>
      </div>`;
    document.body.appendChild(authModal);
    statusNode = authModal.querySelector('.auth-status');
    const form = authModal.querySelector('.auth-form');
    const tabs = Array.from(authModal.querySelectorAll('[data-auth-mode]'));
    const confirmGroup = authModal.querySelector('.auth-confirm-group');
    const confirmInput = authModal.querySelector('#auth-password-confirm');
    const passwordInput = authModal.querySelector('#auth-password');
    const submitButton = authModal.querySelector('.auth-submit');
    const forgotButton = authModal.querySelector('.auth-forgot');
    let mode = 'login';

    // 가입 확인: 메일의 링크 대신 인증번호를 이 창에 넣는다. 메일을 다른 기기에서 열어도 가입하던 기기에서 로그인된다.
    const sheet = authModal.querySelector('.auth-sheet');
    const codeForm = authModal.querySelector('.auth-code-form');
    const codeInput = authModal.querySelector('#auth-code');
    const formStatus = statusNode;
    let codeEmail = '', codePassword = '', recovering = false;

    // password가 없으면 비밀번호 찾기: 번호가 맞으면 'passwordrecovery' 신호로 account.js가 새 비밀번호 창을 연다.
    function showCodeStep(email, password) {
      codeEmail = email; codePassword = password || ''; recovering = !password;
      codeInput.value = '';
      codeForm.querySelector('.auth-code-email').textContent = email;
      codeForm.querySelector('.auth-code-sent').textContent = recovering ? '계정이 있으면 메일로 인증번호를 보냈어요.' : '메일로 인증번호를 보냈어요.';
      codeForm.querySelector('.auth-code-submit').textContent = recovering ? '확인하고 비밀번호 바꾸기' : '확인하고 로그인';
      codeForm.querySelector('.auth-code-back').textContent = recovering ? '로그인으로 돌아가기' : '다른 이메일로 하기';
      authModal.querySelector('#auth-title').textContent = recovering ? '비밀번호 찾기' : '이메일 확인';
      sheet.classList.add('is-code');
      statusNode = codeForm.querySelector('.auth-code-status');
      setStatus('', false);
      codeInput.focus();
    }
    function leaveCodeStep(nextMode) {
      sheet.classList.remove('is-code');
      statusNode = formStatus;
      codePassword = '';
      setMode(nextMode);
    }
    // 다른 기기에서 이미 확인을 끝냈으면 번호 없이 바로 로그인한다. 'in' | 'waiting'(아직 확인 전) | 'unknown'
    async function loginIfConfirmed() {
      if (recovering) return 'unknown';
      try {
        const result = await getClient().auth.signInWithPassword({ email: codeEmail, password: codePassword });
        if (result.error) return /email not confirmed/i.test(String(result.error.message)) ? 'waiting' : 'unknown';
        if (!result.data || !result.data.user) return 'unknown';
        leaveCodeStep('login');
        closeModal(result.data.user);
        return 'in';
      } catch (error) { return 'unknown'; }
    }
    // 서버는 이미 확인된 이메일에는 메일을 보내지 않고도 성공이라고 답한다. 그래서 로그인되는지 먼저 본다.
    async function sendCode(knownWaiting) {
      const state = knownWaiting ? 'waiting' : await loginIfConfirmed();
      if (state === 'in') return;
      try {
        const auth = getClient().auth;
        const result = recovering ? await auth.resetPasswordForEmail(codeEmail) : await auth.resend({ type: 'signup', email: codeEmail });
        if (result.error) throw result.error;
        setStatus(recovering
          ? '인증번호를 다시 요청했어요. 메일이 안 오면 가입한 이메일이 맞는지, 스팸함에 있는지 확인해 주세요.'
          : state === 'waiting'
          ? '인증번호를 새로 보냈어요. 가장 최근에 온 메일의 번호를 적어 주세요. 안 보이면 스팸함도 확인해 주세요.'
          : '인증번호를 요청했어요. 메일이 안 오면 이미 가입된 이메일일 수 있으니, 아래 ‘다른 이메일로 하기’를 누르고 로그인해 보세요.', false);
      } catch (error) {
        setStatus(Number(error && error.status) === 429 ? '방금 보냈어요. 1분쯤 뒤에 다시 눌러 주세요.' : '메일을 보내지 못했어요. 잠시 후 다시 시도해 주세요.', true);
      }
    }
    codeForm.querySelector('.auth-code-back').addEventListener('click', () => { if (!busy) leaveCodeStep(recovering ? 'login' : 'signup'); });
    codeForm.querySelector('.auth-code-resend').addEventListener('click', async event => {
      if (busy) return;
      const button = event.currentTarget;
      busy = true; button.disabled = true;
      await sendCode();
      busy = false; button.disabled = false;
    });
    codeForm.addEventListener('submit', async event => {
      event.preventDefault();
      if (busy) return;
      const token = codeInput.value.replace(/\D/g, '');
      if (token.length < 6) { setStatus('메일에 적힌 인증번호를 모두 적어 주세요.', true); return; }
      const button = codeForm.querySelector('.auth-code-submit');
      busy = true; button.disabled = true; setStatus('', false);
      try {
        const result = await getClient().auth.verifyOtp({ email: codeEmail, token, type: recovering ? 'recovery' : 'email' });
        if (result.error) throw result.error;
        if (!result.data || !result.data.user) throw new Error('no user');
        leaveCodeStep('login');
        closeModal(recovering ? null : result.data.user);   // 비밀번호를 바꾸는 중에는 하던 일(사진 올리기 등)을 이어 열지 않는다
      } catch (error) {
        const status = Number(error && error.status);
        if (status === 403 && await loginIfConfirmed() === 'in') return;
        setStatus(status === 429 ? '잠시 후 다시 시도해 주세요.'
          : status === 403 ? '번호가 맞지 않거나 시간이 지났어요. 가장 최근 메일의 번호인지 확인해 주세요.'
            : '확인하지 못했어요. 잠시 후 다시 시도해 주세요.', true);
      } finally { busy = false; button.disabled = false; }
    });

    function setMode(nextMode) {
      mode = nextMode;
      const signup = mode === 'signup';
      authModal.querySelector('#auth-title').textContent = signup ? '가입하기' : '로그인';
      submitButton.textContent = signup ? '가입하기' : '로그인';
      passwordInput.autocomplete = signup ? 'new-password' : 'current-password';
      confirmGroup.hidden = !signup;
      forgotButton.hidden = signup;
      confirmInput.required = signup;
      tabs.forEach(tab => {
        const active = tab.dataset.authMode === mode;
        tab.classList.toggle('is-active', active);
        tab.setAttribute('aria-selected', String(active));
      });
      setStatus('', false);
    }

    tabs.forEach(tab => tab.addEventListener('click', () => setMode(tab.dataset.authMode)));
    // Supabase에서 켜 둔 간편 로그인만 버튼을 보여 줌 (꺼진 방법을 누르면 오류 화면으로 넘어가므로)
    (async () => {
      const config = global.SUPABASE_CONFIG;
      if (!config) return;
      try {
        const response = await global.fetch(`${config.SUPABASE_URL}/auth/v1/settings`, { headers: { apikey: config.SUPABASE_ANON_KEY } });
        if (!response.ok) return;
        const external = (await response.json()).external || {};
        let any = false;
        authModal.querySelectorAll('[data-oauth]').forEach(button => {
          const id = button.dataset.oauth, short = id.replace(/^custom:/, '');
          const on = Boolean(external[id] || external[short]);
          button.hidden = !on; any = any || on;
        });
        authModal.querySelector('.auth-social').hidden = !any;
      } catch (error) { /* 설정을 못 읽으면 이메일 로그인만 */ }
    })();
    authModal.querySelectorAll('[data-oauth]').forEach(button => button.addEventListener('click', async () => {
      const db = getClient();
      if (!db || !db.auth) { setStatus('로그인 기능을 불러오지 못했어요. 잠시 후 다시 시도해 주세요.', true); return; }
      try { global.sessionStorage.setItem(RETURN_KEY, global.location.hash || '#/'); } catch (error) { /* 저장 못 하면 첫 화면으로 */ }
      const redirectTo = `${global.location.origin}${global.location.pathname}`;
      const result = await db.auth.signInWithOAuth({ provider: button.dataset.oauth, options: { redirectTo } });
      if (result && result.error) {
        const message = String(result.error.message || '');
        setStatus(/not enabled|unsupported|provider/i.test(message) ? '아직 준비 중인 로그인 방법이에요. 이메일로 로그인해 주세요.' : '로그인 창을 열지 못했어요. 잠시 후 다시 시도해 주세요.', true);
      }
    }));
    authModal.querySelector('.auth-close').addEventListener('click', () => closeModal(null));
    authModal.addEventListener('click', event => { if (event.target === authModal) closeModal(null); });
    forgotButton.addEventListener('click', async () => {
      if (busy) return;
      const email = authModal.querySelector('#auth-email').value.trim();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { setStatus('가입한 이메일을 위 칸에 적고 다시 눌러 주세요.', true); return; }
      const db = getClient();
      if (!db || !db.auth) { setStatus('로그인 기능을 불러오지 못했어요. 잠시 후 다시 시도해 주세요.', true); return; }
      busy = true; forgotButton.disabled = true;
      try {
        const result = await db.auth.resetPasswordForEmail(email);
        if (result.error) throw result.error;
        showCodeStep(email);
      } catch (error) {
        setStatus(Number(error && error.status) === 429 ? '잠시 후 다시 시도해 주세요.' : '메일을 보내지 못했어요. 잠시 후 다시 시도해 주세요.', true);
      } finally { busy = false; forgotButton.disabled = false; }
    });
    form.addEventListener('submit', async event => {
      event.preventDefault();
      if (busy) return;
      const email = authModal.querySelector('#auth-email').value.trim();
      const password = passwordInput.value;
      if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        setStatus('이메일 주소를 확인해 주세요.', true); return;
      }
      if (password.length < 6) { setStatus('비밀번호는 6자 이상이어야 해요.', true); return; }
      if (mode === 'signup' && password !== confirmInput.value) {
        setStatus('비밀번호가 서로 달라요.', true); return;
      }
      const nickname = (authModal.querySelector('#auth-nickname').value || '').trim();
      if (mode === 'signup' && (Array.from(nickname).length < 1 || Array.from(nickname).length > 20)) {
        setStatus('닉네임을 1~20자로 입력해 주세요.', true); return;
      }
      const db = getClient();
      if (!db || !db.auth) { setStatus('로그인 기능을 불러오지 못했어요. 잠시 후 다시 시도해 주세요.', true); return; }
      busy = true; submitButton.disabled = true; setStatus('', false);
      try {
        if (mode === 'signup' && await nicknameTaken(db, nickname)) { setStatus(NICKNAME_TAKEN, true); return; }
        const result = mode === 'signup'
          ? await db.auth.signUp({ email, password, options: { data: { nickname } } })
          : await db.auth.signInWithPassword({ email, password });
        if (result.error) throw result.error;
        if (mode === 'signup' && !(result.data && result.data.session)) {
          // 이미 가입된 이메일이면 서버가 오류 대신 빈 identities를 돌려주고 메일은 보내지 않는다.
          const identities = result.data && result.data.user && result.data.user.identities;
          if (Array.isArray(identities) && !identities.length) throw new Error('User already registered');
          showCodeStep(email, password);
          return;
        }
        const user = result.data && (result.data.user || result.data.session && result.data.session.user);
        if (user) closeModal(user);
        else setStatus('로그인하지 못했어요. 잠시 후 다시 시도해 주세요.', true);
      } catch (error) {
        const message = String(error && error.message || '');
        if ((error && Number(error.status) === 429) || /rate limit|too many|429/i.test(message)) {
          setStatus('잠시 후 다시 시도해 주세요.', true);
        } else if (/invalid login credentials/i.test(message)) {
          setStatus('이메일이나 비밀번호가 맞지 않아요.', true);
        } else if (/email not confirmed/i.test(message)) {
          showCodeStep(email, password);   // 가입만 하고 확인을 못 끝낸 경우: 번호를 새로 보내 이어서 끝낸다
          await sendCode(true);
        } else if (/user already registered/i.test(message)) {
          setStatus('이미 가입된 이메일이에요. 로그인 탭에서 들어와 주세요.', true);
        } else {
          setStatus('로그인하지 못했어요. 잠시 후 다시 시도해 주세요.', true);
        }
      } finally {
        busy = false; submitButton.disabled = false;
      }
    });
    setMode('login');
    return authModal;
  }

  const LOGIN_INTRO = '사진을 올리려면 로그인이 필요해요. 사진 보기는 로그인 없이 할 수 있어요.';
  async function requireLogin(intro) {
    const user = await getUser();
    if (user) return user;
    const modal = makeModal();
    if (pendingLogin) return new Promise(resolve => {
      const previous = pendingLogin;
      pendingLogin = value => { previous(value); resolve(value); };
    });
    setStatus('', false);
    modal.querySelector('.auth-intro').textContent = typeof intro === 'string' ? intro : LOGIN_INTRO;
    modal.classList.add('open');
    return new Promise(resolve => { pendingLogin = resolve; });
  }

  function getNickname(user) {
    const meta = user && user.user_metadata || {};
    const value = [meta.nickname, meta.name, meta.full_name, meta.user_name, meta.preferred_username].find(item => typeof item === 'string' && item.trim());
    return value ? Array.from(value.trim()).slice(0, 20).join('') : '';
  }

  const NICKNAME_TAKEN = '다른 사람이 쓰고 있는 닉네임이에요. 다른 닉네임을 정해 주세요.';
  // 확인하지 못했을 때는 막지 않는다. 겹치는 닉네임은 서버가 저장할 때 한 번 더 막는다.
  async function nicknameTaken(db, nickname) {
    const { data, error } = await db.rpc('nickname_available', { value: nickname });
    return !error && data === false;
  }

  async function setNickname(nickname) {
    const value = String(nickname || '').trim();
    if (Array.from(value).length < 1 || Array.from(value).length > 20) throw new Error('닉네임을 1~20자로 입력해 주세요.');
    const db = getClient();
    if (!db || !db.auth) throw new Error('로그인 기능을 불러오지 못했어요.');
    if (await nicknameTaken(db, value)) throw new Error(NICKNAME_TAKEN);
    const result = await db.auth.updateUser({ data: { nickname: value } });
    if (result.error) throw result.error;
    const user = result.data && result.data.user;
    if (typeof global.CustomEvent === 'function') global.dispatchEvent(new CustomEvent('authchange', { detail: { user } }));
    return user;
  }

  async function signOut() {
    const db = getClient();
    if (!db || !db.auth) return;
    const result = await db.auth.signOut();
    if (result.error) throw result.error;
  }

  global.OurAuth = Object.freeze({ getClient, getUser, requireLogin, signOut, getNickname, setNickname, NICKNAME_TAKEN });

  function renderHomeAuthStatus(user) {
    const container = document.getElementById('home-auth-status');
    const login = document.getElementById('home-auth-login');
    const name = document.getElementById('home-auth-name');
    const separator = document.getElementById('home-auth-separator');
    const logout = container && container.querySelector('[data-auth-sign-out]');
    if (!container || !login || !name || !separator || !logout) return;
    const loggedIn = Boolean(user);
    login.hidden = loggedIn;
    name.textContent = loggedIn ? `${getNickname(user) || String(user.email || '').split('@')[0]}님` : '';
    name.hidden = !loggedIn;
    separator.hidden = !loggedIn;
    logout.hidden = !loggedIn;
    const myPhotos = document.getElementById('btn-open-my-photos');
    if (myPhotos) myPhotos.hidden = !loggedIn;
    document.querySelectorAll('[data-login-only]').forEach(node => { node.hidden = !loggedIn; });
  }

  function setupHomeAuthStatus() {
    const container = document.getElementById('home-auth-status');
    const loginButton = document.getElementById('home-auth-login');
    if (!container) return;
    let authChangeVersion = 0;
    global.addEventListener('authchange', event => {
      authChangeVersion += 1;
      renderHomeAuthStatus(event.detail && event.detail.user || null);
    });
    if (loginButton) loginButton.addEventListener('click', () => requireLogin());
    const myPhotosButton = document.getElementById('btn-open-my-photos');
    if (myPhotosButton) myPhotosButton.addEventListener('click', () => { global.location.hash = '#/my-photos'; });
    const logoutButton = container.querySelector('[data-auth-sign-out]');
    if (logoutButton) logoutButton.addEventListener('click', async () => {
      logoutButton.disabled = true;
      try { await signOut(); }
      catch (error) { console.error('로그아웃하지 못했습니다.', error); }
      finally { logoutButton.disabled = false; }
    });
    const initialVersion = authChangeVersion;
    getUser().then(user => {
      if (authChangeVersion === initialVersion) renderHomeAuthStatus(user);
    });
  }

  setupHomeAuthStatus();
})(globalThis);
