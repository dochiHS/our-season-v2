// 아래에서 올라오는 확인 창 하나를 만드는 공통 도구. 기존 .modal-overlay / .modal-sheet 모양을 그대로 쓴다.
(function (global) {
  'use strict';

  function element(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function button(className, text, onClick) {
    const node = element('button', className, text);
    node.type = 'button';
    if (onClick) node.addEventListener('click', onClick);
    return node;
  }

  // build(body, close) 로 내용을 채운다. close(값)을 부르면 창이 닫히고 그 값으로 끝난다. X·바깥·뒤로가기는 null.
  function open(title, build) {
    return new Promise(resolve => {
      const overlay = element('div', 'modal-overlay safety-sheet');
      overlay.setAttribute('role', 'dialog');
      overlay.setAttribute('aria-modal', 'true');
      overlay.setAttribute('aria-label', title);
      const sheet = element('div', 'modal-sheet');
      const header = element('div', 'sheet-header');
      const body = element('div', 'safety-sheet-body');
      let closed = false;
      const close = value => {
        if (closed) return;
        closed = true;
        overlay.remove();
        let done = false;
        const finish = () => { if (done) return; done = true; global.removeEventListener('popstate', finish); resolve(value === undefined ? null : value); };
        // modal-back.js가 뒤로가기 기록을 걷어 낼 때까지 기다려야, 바로 이어 여는 창이 닫히지 않는다.
        if (document.querySelector('.modal-overlay.open')) { finish(); return; }
        global.addEventListener('popstate', finish);
        global.setTimeout(finish, 400);
      };
      const closeButton = button('btn-close-modal', '×', () => { if (!overlay.dataset.busy) close(null); });
      closeButton.setAttribute('aria-label', '닫기');
      header.append(element('h3', 'sheet-title', title), closeButton);
      sheet.append(header, body);
      overlay.appendChild(sheet);
      overlay.addEventListener('click', event => { if (event.target === overlay) closeButton.click(); });
      build(body, close, busy => { if (busy) overlay.dataset.busy = '1'; else delete overlay.dataset.busy; });
      document.body.appendChild(overlay);
      overlay.classList.add('open');
    });
  }

  function notice(title, message) {
    return open(title, (body, close) => {
      body.append(element('p', '', message), button('me-primary-button safety-wide', '확인', () => close(true)));
    });
  }

  global.OurSheets = Object.freeze({ open, notice, element, button });
})(globalThis);
