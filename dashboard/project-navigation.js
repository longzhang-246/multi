(() => {
  'use strict';

  const app = document.querySelector('.app');
  const sidebar = document.querySelector('#projectSidebar');
  const toggle = document.querySelector('#projectSidebarToggle');
  const manage = document.querySelector('#manageProjectCategories');
  const narrow = window.matchMedia('(max-width: 720px)');
  const collapsed = new Set();
  let navigation = { categories: [], assignments: {}, sidebarHidden: false };
  let saveNavigation;
  let mobileOpen = false;
  let saving = false;
  let visibleProjects = [];

  const closeMobile = document.createElement('button');
  closeMobile.type = 'button';
  closeMobile.className = 'btn project-mobile-close';
  closeMobile.textContent = '收起';
  const sidebarBrand = sidebar.querySelector('.brand');
  if (sidebarBrand) sidebarBrand.append(closeMobile);

  const dialog = document.createElement('dialog');
  dialog.id = 'projectCategoriesDialog';
  dialog.setAttribute('aria-labelledby', 'categoryDialogTitle');
  dialog.innerHTML = `<div class="dialog" style="width:min(440px,calc(100vw - 24px))">
    <div class="dialog-head"><h2 id="categoryDialogTitle">项目分类</h2><button type="button" class="x" data-close aria-label="关闭">×</button></div>
    <form class="category-form" data-category-form>
      <label>编辑分类<select data-edit></select></label>
      <label>上一级<select data-parent></select></label>
      <label>分类名称<input data-name maxlength="40" required placeholder="例如：交付项目"></label>
      <div><button class="btn primary" type="submit">保存分类</button> <button class="btn" type="button" data-delete>删除空分类</button></div>
    </form>
    <form class="category-form" data-project-form>
      <label>项目<select data-project multiple size="6" aria-label="选择要迁移的项目（可多选）"></select></label>
      <label style="display:flex;align-items:center;gap:7px;font-weight:400;color:#4b5563;font-size:12px"><input type="checkbox" data-unclassified-only style="width:auto">只看未分类（默认列表已标注每个项目的当前分类）</label>
      <label>移到分类<select data-destination></select></label>
      <div><button class="btn primary" type="submit" data-move>迁移所选项目</button></div>
    </form>
    <p id="projectCategoryStatus" role="status"></p>
  </div>`;
  document.body.append(dialog);

  const field = (name) => dialog.querySelector('[data-' + name + ']');
  const selectedProjectIds = () => [...field('project').selectedOptions].map(option => option.value).filter(Boolean);
  const status = dialog.querySelector('#projectCategoryStatus');
  function categoryLabel(category) {
    const parent = navigation.categories.find(item => item.id === category.parentId);
    return parent ? parent.name + ' / ' + category.name : category.name;
  }

  function projectOptionLabel(project) {
    const category = navigation.categories.find(item => item.id === navigation.assignments[project.id]);
    return (category ? categoryLabel(category) : '未分类') + ' · ' + project.name;
  }

  function fillOptions(select, options, selected) {
    select.replaceChildren(...options.map(([value, label]) => new Option(label, value)));
    select.value = options.some(([value]) => value === selected) ? selected : (options[0]?.[0] || '');
  }

  function updateCategoryFields() {
    const editing = navigation.categories.find(category => category.id === field('edit').value);
    const children = editing && navigation.categories.some(category => category.parentId === editing.id);
    const parents = navigation.categories.filter(category => !category.parentId && category.id !== editing?.id);
    fillOptions(field('parent'), [['', '无（一级分类）'], ...parents.map(category => [category.id, category.name])], editing?.parentId);
    field('parent').disabled = Boolean(children);
    field('name').value = editing?.name || '';
    field('delete').disabled = !editing || Boolean(children) || Object.values(navigation.assignments).includes(editing.id);
  }

  function updateDestination() {
    const projectIds = selectedProjectIds();
    const assigned = [...new Set(projectIds.map(id => navigation.assignments[id] || ''))];
    fillOptions(field('destination'), [['', '未分类'], ...navigation.categories.map(category => [category.id, categoryLabel(category)])],
      assigned.length === 1 ? assigned[0] : '');
    field('move').disabled = projectIds.length === 0;
  }

  function refreshDialog(projectId, categoryId) {
    fillOptions(field('edit'), [['', '新建分类'], ...navigation.categories.map(category => [category.id, categoryLabel(category)])], categoryId);
    const onlyUnclassified = Boolean(field('unclassified-only')?.checked);
    const projects = visibleProjects.filter(project => project.projectId)
      .filter(project => !onlyUnclassified || !navigation.assignments[project.id]);
    fillOptions(field('project'), projects.map(project => [project.id, projectOptionLabel(project)]), projectId);
    if (projectId) {
      for (const option of field('project').options) option.selected = option.value === projectId;
    }
    updateCategoryFields();
    updateDestination();
  }

  function applySidebar() {
    const hidden = narrow.matches ? !mobileOpen : navigation.sidebarHidden;
    app.classList.toggle('no-sidebar', hidden);
    toggle.setAttribute('aria-expanded', String(!hidden));
    const label = hidden ? '展开项目栏' : '收起项目栏';
    toggle.querySelector('span').textContent = label;
    toggle.setAttribute('aria-label', label);
    toggle.title = label;
  }

  async function save(next, message, onSuccess) {
    if (saving || !saveNavigation) return;
    saving = true;
    try {
      const result = await saveNavigation(next);
      navigation = result.navigation;
      applySidebar();
      renderSidebar();
      onSuccess?.();
      status.textContent = message;
    } catch (error) {
      status.textContent = '保存失败：' + error.message;
      if (!dialog.open) toast(status.textContent);
    } finally {
      saving = false;
    }
  }

  function setMobileOpen(open) {
    mobileOpen = open;
    applySidebar();
    (open ? closeMobile : toggle).focus();
  }

  toggle.addEventListener('click', () => {
    if (narrow.matches) setMobileOpen(!mobileOpen);
    else void save({ ...navigation, sidebarHidden: !navigation.sidebarHidden }, '');
  });
  closeMobile.addEventListener('click', () => setMobileOpen(false));
  sidebar.addEventListener('keydown', event => {
    if (event.key === 'Escape' && narrow.matches && mobileOpen) setMobileOpen(false);
  });
  document.querySelector('#groups').addEventListener('click', event => {
    const summary = event.target.closest('summary[data-category]');
    if (summary) {
      const id = summary.dataset.category;
      if (summary.parentElement.open) collapsed.add(id);
      else collapsed.delete(id);
    }
    if (narrow.matches && event.target.closest('[data-group]') && !event.target.closest('[data-pin-project]')) {
      setMobileOpen(false);
    }
  });
  narrow.addEventListener('change', () => {
    mobileOpen = false;
    applySidebar();
  });

  manage.addEventListener('click', () => {
    if (!saveNavigation) return;
    refreshDialog(window.__chatBridge.activeId);
    status.textContent = '';
    dialog.showModal();
  });
  field('close').addEventListener('click', () => dialog.close());
  field('edit').addEventListener('change', updateCategoryFields);
  field('project').addEventListener('change', updateDestination);
  field('unclassified-only').addEventListener('change', () => refreshDialog(selectedProjectIds()[0], field('edit').value));
  field('category-form').addEventListener('submit', event => {
    event.preventDefault();
    const id = field('edit').value || crypto.randomUUID();
    const name = field('name').value.trim();
    const parentId = field('parent').value || null;
    if (!name) return;
    const categories = [...navigation.categories];
    const index = categories.findIndex(category => category.id === id);
    const category = { id, name, parentId };
    if (index === -1) categories.push(category);
    else categories[index] = category;
    void save({ ...navigation, categories }, '已保存分类', () => refreshDialog(selectedProjectIds()[0], id));
  });
  field('delete').addEventListener('click', () => {
    const id = field('edit').value;
    if (!id || field('delete').disabled) return;
    void save({ ...navigation, categories: navigation.categories.filter(category => category.id !== id) },
      '已删除空分类', () => refreshDialog(selectedProjectIds()[0]));
  });
  field('project-form').addEventListener('submit', event => {
    event.preventDefault();
    const projectIds = selectedProjectIds();
    if (!projectIds.length) return;
    const assignments = { ...navigation.assignments };
    const categoryId = field('destination').value;
    for (const projectId of projectIds) {
      if (categoryId) assignments[projectId] = categoryId;
      else delete assignments[projectId];
    }
    void save({ ...navigation, assignments }, `已迁移 ${projectIds.length} 个项目`, () => refreshDialog(projectIds[0], field('edit').value));
  });

  window.projectNavigation = {
    configure(value, saveCallback) {
      if (!saving && value) navigation = value;
      saveNavigation = saveCallback;
      applySidebar();
    },
    matches(project, query) {
      const category = navigation.categories.find(item => item.id === navigation.assignments[project.id]);
      return Boolean(category && categoryLabel(category).toLowerCase().includes(query));
    },
    render(projects, renderProject, query, allProjects) {
      visibleProjects = allProjects || projects;
      const categoryIds = new Set(navigation.categories.map(category => category.id));
      const rows = new Map();
      for (const project of projects) {
        const assignment = navigation.assignments[project.id];
        const key = categoryIds.has(assignment) ? assignment : '';
        if (!rows.has(key)) rows.set(key, []);
        rows.get(key).push(project);
      }
      const section = (id, label, count, body) =>
        `<details class="project-category"${query || !collapsed.has(id) ? ' open' : ''}>
          <summary data-category="${esc(id)}"><span>${esc(label)}</span><small>${count}</small></summary>${body}
        </details>`;
      function categorySection(category) {
        const items = rows.get(category.id) || [];
        const children = navigation.categories.filter(child => child.parentId === category.id);
        const count = items.length + children.reduce((total, child) => total + (rows.get(child.id)?.length || 0), 0);
        if (query && !count) return '';
        const body = children.map(categorySection).join('') + items.map(renderProject).join('');
        return section(category.id, category.name, count, body || '<div class="empty">暂无项目</div>');
      }
      const uncategorized = rows.get('') || [];
      if (query && !projects.length) return '<div class="empty">没有匹配的项目群聊。</div>';
      return navigation.categories.filter(category => !category.parentId).map(categorySection).join('') +
        (!query || uncategorized.length ? section('uncategorized', '未分类', uncategorized.length,
          uncategorized.map(renderProject).join('') || '<div class="empty">暂无项目</div>') : '');
    },
  };
  applySidebar();
  renderSidebar();
})();
