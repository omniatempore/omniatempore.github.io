// Only runs in browsers too old for the site (no JavaScript-module support).
(function () {
  var h = document.getElementById('hint');
  if (h) h.textContent = 'This browser is too old to open this page. Please update it, or use a current Chrome, Safari, Firefox or Edge.';
  var f = document.getElementById('gate');
  if (f) f.onsubmit = function () { return false; };
})();
