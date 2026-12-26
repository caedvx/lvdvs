function bootFailed(why) {
  if (!document.getElementById('boot')) return;
  document.getElementById('boot').textContent = 'LVDVS could not start.';
  document.getElementById('boot-why').textContent = why + ' An ad blocker may have stopped one of its files: turn it off for this page, then reload.';
}
addEventListener('error', function (e) { bootFailed(e.message || 'A file did not load.'); }, true);
addEventListener('unhandledrejection', function (e) { bootFailed(String(e.reason)); });
