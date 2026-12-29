/** 앱 운영 정보: 개인정보처리방침·약관·탈퇴 안내에 함께 쓰입니다. 출시 전에 두 값을 채우세요. */
(function (global) {
  'use strict';
  global.APP_INFO = Object.freeze({
    OPERATOR_NAME: '강혜성',  // 운영자 이름 (개인정보 보호책임자로도 표시)
    CONTACT_EMAIL: 'tpfkvlahs12@naver.com',  // 공개해도 되는 문의용 이메일
    TERMS_VERSION: '2026-12-29'   // 약관이나 처리방침이 크게 바뀌면 날짜를 바꾸세요. 다시 동의를 받습니다.
  });
  function fill() {
    document.querySelectorAll('[data-operator]').forEach(node => { node.textContent = global.APP_INFO.OPERATOR_NAME || '(출시 전 입력 예정)'; });
    document.querySelectorAll('[data-contact]').forEach(node => {
      const email = global.APP_INFO.CONTACT_EMAIL;
      node.textContent = email || '(출시 전 입력 예정)';
      if (email && node.tagName === 'A') node.href = `mailto:${email}`;
    });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', fill, { once: true }); else fill();
})(globalThis);
