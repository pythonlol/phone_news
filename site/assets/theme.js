(function () {
  'use strict';
  var KEY = 'phone-news-theme';
  var VALID = ['dark', 'light', 'eye'];
  function read() {
    try {
      var t = localStorage.getItem(KEY);
      return VALID.indexOf(t) >= 0 ? t : 'dark';
    } catch (e) { return 'dark'; }
  }
  function apply(theme, persist) {
    var t = VALID.indexOf(theme) >= 0 ? theme : 'dark';
    document.documentElement.setAttribute('data-theme', t);
    if (persist) {
      try { localStorage.setItem(KEY, t); } catch (e) { /* ignore */ }
    }
    var btns = document.querySelectorAll('[data-set-theme]');
    for (var i = 0; i < btns.length; i++) {
      var active = btns[i].getAttribute('data-set-theme') === t;
      btns[i].classList.toggle('active', active);
      btns[i].setAttribute('aria-pressed', active ? 'true' : 'false');
    }
  }
  apply(read(), false);
  document.addEventListener('click', function (ev) {
    var el = ev.target && ev.target.closest ? ev.target.closest('[data-set-theme]') : null;
    if (el) apply(el.getAttribute('data-set-theme'), true);
  });
  window.addEventListener('storage', function (ev) {
    if (ev.key === KEY) apply(read(), false);
  });
})();
