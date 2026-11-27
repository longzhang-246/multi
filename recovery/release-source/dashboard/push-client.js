(function () {
  function urlBase64ToUint8Array(base64String) {
    const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
    const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
    const raw = atob(base64);
    return Uint8Array.from([...raw].map((c) => c.charCodeAt(0)));
  }
  async function token() {
    try { return (await window.mdcAuth?.getToken?.()) || ''; } catch { return ''; }
  }
  async function api(path, options = {}) {
    const t = await token();
    const r = await fetch(path, { ...options, headers: { 'content-type': 'application/json', ...(t ? { 'x-mdc-token': t } : {}), ...(options.headers || {}) }, cache: 'no-store' });
    const data = await r.json().catch(() => null);
    if (!r.ok) throw new Error(data?.error || 'HTTP ' + r.status);
    return data;
  }
  async function bind() {
    const btn = document.querySelector('#pushBtn');
    if (!btn) return;
    if (/Electron/i.test(navigator.userAgent) || !('serviceWorker' in navigator) || !('PushManager' in window)) {
      btn.hidden = true;
      return;
    }
    const registration = await navigator.serviceWorker.ready.catch(() => null);
    if (!registration) { btn.hidden = true; return; }
    const existing = await registration.pushManager.getSubscription().catch(() => null);
    btn.title = existing ? '通知已开启' : '开启任务完成通知';
    btn.style.color = existing ? '#27745a' : '#557564';
    btn.addEventListener('click', async () => {
      btn.disabled = true;
      try {
        if (Notification.permission !== 'granted') {
          const permission = await Notification.requestPermission();
          if (permission !== 'granted') throw new Error('通知权限未开启');
        }
        let subscription = await registration.pushManager.getSubscription();
        if (!subscription) {
          const key = await api('/api/push/public-key');
          subscription = await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64ToUint8Array(key.publicKey) });
        }
        await api('/api/push/subscribe', { method: 'POST', body: JSON.stringify(subscription.toJSON()) });
        btn.title = '通知已开启';
        btn.style.color = '#27745a';
        btn.textContent = '🔔';
        window.toast?.('任务完成通知已开启');
      } catch (error) {
        btn.title = '通知开启失败：' + error.message;
        window.toast?.('通知开启失败：' + error.message);
      } finally { btn.disabled = false; }
    });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bind);
  else bind();
})();
