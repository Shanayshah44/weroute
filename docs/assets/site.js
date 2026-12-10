(function () {
  'use strict';
  var cfg = window.WEROUTE_SITE || {};

  // Fill placeholders: <span data-site="contactEmail">, <a data-site-mailto>, store buttons.
  document.querySelectorAll('[data-site]').forEach(function (el) {
    var value = cfg[el.getAttribute('data-site')];
    if (value) el.textContent = value;
  });
  document.querySelectorAll('[data-site-mailto]').forEach(function (el) {
    if (cfg.contactEmail) {
      el.setAttribute('href', 'mailto:' + cfg.contactEmail);
      if (!el.textContent.trim()) el.textContent = cfg.contactEmail;
    }
  });
  document.querySelectorAll('[data-store]').forEach(function (el) {
    var url = el.getAttribute('data-store') === 'ios' ? cfg.appStoreUrl : cfg.playStoreUrl;
    if (url) {
      el.setAttribute('href', url);
      el.hidden = false;
    }
  });
  document.querySelectorAll('[data-store-soon]').forEach(function (el) {
    el.hidden = Boolean(cfg.appStoreUrl || cfg.playStoreUrl);
  });
  var year = document.getElementById('year');
  if (year) year.textContent = String(new Date().getFullYear());

  // ---------------------------------------------------------------- invite page (/join/?code=ABCD2345)
  var joinRoot = document.getElementById('join');
  if (!joinRoot) return;

  var ALPHABET = /^[0-9A-HJKMNP-TV-Z]{8}$/;
  function normalize(input) {
    var cleaned = String(input || '')
      .toUpperCase()
      .replace(/[\s\-_.]/g, '')
      .replace(/O/g, '0')
      .replace(/[IL]/g, '1');
    return ALPHABET.test(cleaned) ? cleaned : null;
  }

  var params = new URLSearchParams(window.location.search);
  var code = normalize(params.get('code'));
  var withCode = document.getElementById('join-with-code');
  var withoutCode = document.getElementById('join-without-code');
  if (!code) {
    withCode.hidden = true;
    withoutCode.hidden = false;
    return;
  }

  var pretty = code.slice(0, 4) + '-' + code.slice(4);
  document.getElementById('join-code').textContent = pretty;
  document.title = 'Join with code ' + pretty + ' · ' + (cfg.appName || 'WeRoute');

  var scheme = cfg.scheme || 'weroute';
  var isAndroid = /android/i.test(navigator.userAgent);
  var deepLink = scheme + '://join/' + code;
  if (isAndroid && cfg.androidPackage) {
    // Chrome on Android: intent URL opens the app, or falls back to the Play Store when it isn't installed.
    deepLink =
      'intent://join/' + code + '#Intent;scheme=' + scheme + ';package=' + cfg.androidPackage +
      (cfg.playStoreUrl ? ';S.browser_fallback_url=' + encodeURIComponent(cfg.playStoreUrl) : '') + ';end';
  }
  document.getElementById('open-app').setAttribute('href', deepLink);

  var copyButton = document.getElementById('copy-code');
  copyButton.addEventListener('click', function () {
    var done = function () {
      copyButton.textContent = 'Copied!';
      setTimeout(function () {
        copyButton.textContent = 'Copy code';
      }, 2000);
    };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(code).then(done, function () {});
    }
  });
})();
