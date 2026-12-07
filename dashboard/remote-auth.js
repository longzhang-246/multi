(function () {
  if (window.mdcAuth && typeof window.mdcAuth.getToken === 'function') return;
  if (/Electron/i.test(navigator.userAgent)) return;
  const token = localStorage.getItem('mdcRemoteToken') || '';
  if (!token && location.pathname !== '/remote.html') {
    location.replace('/remote.html?next=' + encodeURIComponent(location.pathname + location.search));
    return;
  }
  window.mdcAuth = {
    getToken: async () => token,
    refreshToken: async () => token,
    remote: true,
  };
})();
