(function () {
  if (window.mdcAuth && typeof window.mdcAuth.getToken === 'function') return;
  if (/Electron/i.test(navigator.userAgent)) return;
  const localHost = location.hostname === 'localhost' || location.hostname === '127.0.0.1' || location.hostname === '::1';
  if (localHost) {
    window.mdcAuth = {
      getToken: async () => '',
      refreshToken: async () => '',
      remote: false,
      local: true,
    };
    return;
  }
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
