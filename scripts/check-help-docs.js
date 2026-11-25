const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const helpPath = path.join(root, 'dashboard', 'help.html');
const changelogPath = path.join(root, 'docs', 'help', 'CHANGELOG.md');
const failures = [];

if (!fs.existsSync(helpPath)) failures.push('缺少 dashboard/help.html');
if (!fs.existsSync(changelogPath)) failures.push('缺少 docs/help/CHANGELOG.md');

if (fs.existsSync(helpPath)) {
  const html = fs.readFileSync(helpPath, 'utf8');
  const required = ['快速开始', '群聊界面', '新建群聊', '模型与服务商', '大脑与分配顺序', '群信息与添加成员', '群聊规则', '任务模式与方案确认', '执行、审查与交付', '建议群流程', '右侧交付轨道', '设置页', '安全边界', '快捷键', '常见问题', '使用帮助群', '文档同步规则'];
  for (const section of required) if (!html.includes(section)) failures.push(`帮助文档缺少章节：${section}`);
  if (!html.includes('文档版本：2.0.0')) failures.push('帮助文档缺少版本号');
  const images = [...html.matchAll(/src="(\/assets\/help\/[^"]+)"/g)].map((match) => match[1]);
  if (!images.length) failures.push('帮助文档没有引用截图');
  for (const src of images) {
    const file = path.join(root, 'dashboard', src.replace(/^\//, ''));
    if (!fs.existsSync(file)) failures.push(`帮助文档图片不存在：${src}`);
  }
}

if (fs.existsSync(changelogPath)) {
  const log = fs.readFileSync(changelogPath, 'utf8');
  if (!log.includes('2026-11-25')) failures.push('变更记录缺少日期');
}

if (failures.length) {
  console.error('帮助文档检查失败：');
  for (const failure of failures) console.error(`- ${failure}`);
  process.exit(1);
}
console.log('帮助文档检查通过：章节、版本、截图和变更记录齐全');
