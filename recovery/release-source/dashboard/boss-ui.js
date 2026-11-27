(function () {
  if (document.querySelector('.boss-dock')) return;
  const items = [
    ['/group-chat.html', '群聊'],
    ['/usage.html', '消费'],
    ['/ideas.html', '点子'],
    ['/settings.html', '设置'],
    ['/help.html', '帮助'],
  ];
  const nav = document.createElement('div');
  nav.className = 'boss-dock';
  nav.setAttribute('role', 'navigation');
  nav.setAttribute('aria-label', 'BOSS 工作台导航');
  nav.innerHTML = items.map(([href, label]) => {
    const active = location.pathname === href ? ' active' : '';
    return `<a class="${active.trim()}" href="${href}"><span class="dock-dot"></span>${label}</a>`;
  }).join('');
  document.body.appendChild(nav);
  document.body.classList.add('has-boss-dock');
})();
