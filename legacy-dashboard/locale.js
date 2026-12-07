'use strict';

(() => {
  const entries = new Map();
  for (const entry of window.studioLocaleCatalog) for (const alias of entry) if (!entries.has(alias)) entries.set(alias, entry);
  const key = 'mdc.v12.language';
  let language = localStorage.getItem(key) === 'en' ? 'en' : 'zh';
  const origins = new WeakMap();
  const raw = 'pre,code,script,style,svg,[contenteditable],[data-i18n-raw],#u6-flow-goal,[data-field="task"],[data-field="model"]';
  const attributes = ['placeholder', 'aria-label', 'title'];

  const translate = (value) => {
    const source = value.trim();
    const entry = entries.get(source);
    if (entry) return value.replace(source, entry[language === 'en' ? 1 : 0]);
    if (language === 'en') {
      return value.replace(/^今日 · /, 'Today · ').replace(/^Token 未知$/, 'Unknown tokens')
        .replace(/^(\d+) 笔未知$/, '$1 unknown calls').replace(/ · 通过$/, ' · Passed');
    }
    return value.replace(/^([\d,.—]+) Token$/, '$1 词元').replace(/^Token 未知$/, '词元未知')
      .replace(/^(\d+) tasks?$/, '$1 项任务').replace(/^(\d+) running$/, '$1 个运行中')
      .replace(/^(\d+) attempts?$/, '尝试 $1 次').replace(/^(\d+) records?\(s\)$/, '$1 条记录')
      .replace(/^(\d+) route\(s\)$/, '$1 条路由').replace(/^STEP (\d+) \/ (\d+)$/, '第 $1 步，共 $2 步')
      .replace(/^v([\d.]+) · LOCAL$/, '版本 $1 · 本地')
      .replace(/^(\d+) calls$/, '$1 次调用').replace(/^(\d+) price\(s\)$/, '$1 个价格条目')
      .replace(/^(\d+) day\(s\) · month (.+)$/, '$1 天 · 本月 $2')
      .replace(/^known (\$[\d.]+) · unknown (\d+) · no budget$/, '已知 $1 · 未知 $2 · 无预算')
      .replace(/^known (\$[\d.]+)$/, '已知 $1').replace(/^unknown (\d+)$/, '未知 $1')
      .replace(/^(\d+)% of monthly budget$/, '已用月度预算 $1%');
  };

  function update(node, field, current, write) {
    const saved = origins.get(node) || {};
    const original = saved[field]?.translated === current ? saved[field].original : current;
    const translated = translate(original);
    saved[field] = { original, translated };
    origins.set(node, saved);
    if (translated !== current) write(translated);
  }

  function textNode(node) {
    const element = node.parentElement;
    if (!element || element.closest(raw + ',textarea') || !node.nodeValue.trim()) return;
    update(node, 'text', node.nodeValue, (value) => {
      if (element.tagName === 'OPTION' && !element.hasAttribute('value')) element.value = element.text;
      node.nodeValue = value;
    });
  }

  function elements(node) {
    if (node.closest(raw)) return;
    for (const name of attributes) {
      if (node.hasAttribute(name)) update(node, name, node.getAttribute(name), (value) => node.setAttribute(name, value));
    }
  }

  function walk(node) {
    if (node.nodeType === Node.TEXT_NODE) { textNode(node); return; }
    if (node.nodeType !== Node.ELEMENT_NODE || node.closest(raw)) return;
    elements(node);
    node.querySelectorAll('[placeholder],[aria-label],[title]').forEach(elements);
    const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) textNode(walker.currentNode);
  }

  function select(next) {
    language = next === 'en' ? 'en' : 'zh';
    document.documentElement.lang = language === 'en' ? 'en' : 'zh-CN';
    document.body.dataset.language = language;
    const button = document.getElementById('languageToggle');
    button.textContent = language === 'en' ? 'English' : '简体中文';
    button.setAttribute('aria-label', language === 'en' ? 'Switch to Chinese' : '切换至英文');
    document.title = language === 'en' ? 'Multi-AI Studio · Development Console' : 'Multi-AI Studio · 开发控制台';
    walk(document.body);
    window.dispatchEvent(new Event('studio:language'));
  }

  window.studioLocale = {
    translate,
    phrase: (zh, en) => language === 'en' ? en : zh,
    formatLocale: () => language === 'en' ? 'en-US' : 'zh-CN',
    setPreference(next) { localStorage.setItem(key, next === 'en' ? 'en' : 'zh'); select(next); },
  };
  document.getElementById('languageToggle').addEventListener('click', () => window.studioLocale.setPreference(language === 'en' ? 'zh' : 'en'));
  select(language);
  new MutationObserver((changes) => {
    const added = new Set();
    for (const change of changes) {
      if (change.type === 'attributes') elements(change.target);
      else if (change.type === 'characterData') added.add(change.target);
      else change.addedNodes.forEach(node => added.add(node));
    }
    added.forEach(node => { if (node.isConnected) walk(node); });
  }).observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: attributes });
})();
