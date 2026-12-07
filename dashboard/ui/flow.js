/* Multi 3.0 — 全局流程指引
   在关键页面顶部插入一条流程条：项目 → 需求 → 计划 → 审批 → 执行 → 交付。
   当前步骤高亮，已完成的步骤可点击回到对应页面。 */

(function () {
  'use strict';

  var STEPS = [
    { key: 'project', label: '建项目', href: '/projects.html', hint: '先创建一个项目，绑定本机的一个文件夹。' },
    { key: 'requirement', label: '提需求', href: '/requirements.html', hint: '把要做的事写成原始需求，保存后不会被覆盖。' },
    { key: 'plan', label: '生成计划', href: '/plan-editor.html', hint: '在任务中心生成计划，AI 成员会自动加入项目。' },
    { key: 'approve', label: '审批激活', href: '/task-center.html', hint: '计划需要审批后才能开始执行。' },
    { key: 'run', label: '执行', href: '/chat.html', hint: '在群里 @ 成员派任务，或让执行器自动跑。' },
    { key: 'deliver', label: '交付', href: '/results.html', hint: '任务完成后验证交付，成果在「我的成果」里。' }
  ];

  var PAGE_STAGE = {
    '/projects.html': 'project',
    '/requirements.html': 'requirement',
    '/task-center.html': 'plan',
    '/plan-editor.html': 'plan',
    '/chat.html': 'run',
    '/group-chat.html': 'run',
    '/results.html': 'deliver',
    '/workbench.html': 'project',
    '/exam-center.html': 'plan',
    '/quality-center.html': 'deliver',
    '/release-center.html': 'deliver'
  };

  function indexOf(key) {
    for (var i = 0; i < STEPS.length; i++) if (STEPS[i].key === key) return i;
    return -1;
  }

  function build(stageKey) {
    var current = indexOf(stageKey);
    if (current < 0) return null;

    var wrap = document.createElement('div');
    wrap.className = 'mdc-flow';

    var track = document.createElement('div');
    track.className = 'mdc-flow-track';

    STEPS.forEach(function (step, i) {
      var a = document.createElement('a');
      a.className = 'mdc-flow-step' + (i < current ? ' done' : '') + (i === current ? ' now' : '');
      a.href = step.href;
      a.title = step.hint;
      a.innerHTML = '<i>' + (i + 1) + '</i><span>' + step.label + '</span>';
      track.appendChild(a);
      if (i < STEPS.length - 1) {
        var sep = document.createElement('span');
        sep.className = 'mdc-flow-sep';
        sep.textContent = '›';
        track.appendChild(sep);
      }
    });

    var hint = document.createElement('div');
    hint.className = 'mdc-flow-hint';
    hint.innerHTML = '<b>这一步：</b>' + STEPS[current].hint;

    wrap.appendChild(track);
    wrap.appendChild(hint);
    return wrap;
  }

  function mount() {
    var path = location.pathname === '/' ? '/workbench.html' : location.pathname;
    var stage = PAGE_STAGE[path];
    if (!stage) return;
    if (document.querySelector('.mdc-flow')) return;

    var el = build(stage);
    if (!el) return;

    var shell = document.querySelector('.apple-shell') || document.querySelector('.wrap') || document.querySelector('main');
    if (!shell) return;

    // 插在页头之后、第一个内容块之前
    var head = shell.querySelector('header, .apple-head, .head, .ui-page-head, .chat-top, .wb-top, .page-head');
    if (head && head.parentNode === shell) shell.insertBefore(el, head.nextSibling);
    else shell.insertBefore(el, shell.firstChild);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount);
  else mount();
})();
