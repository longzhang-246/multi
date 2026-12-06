export interface PublicSkill {
  id: string;
  name: string;
  category: string;
  description: string;
  content: string;
  enabled: boolean;
  createdAt: string;
  updatedAt: string;
}

export const APPLE_DESIGN_SKILL_CONTENT = `Apple Design（WWDC 流体界面，转译为 Web）
默认所有 Agent 继承。做界面、交互、动效、组件和可用性审查时遵守以下规则。

1. 响应优先
- 按下 pointerdown 立即给反馈，不要等 click/touch-up。
- 交互过程中持续 1:1 更新，不要只在手势结束时动画。
- 清理输入路径上的 debounce、人为等待和 300ms 点击延迟。

2. 直接操纵
- 用 Pointer Events + setPointerCapture；拖动时保留抓取偏移，不能跳到元素中心。
- 记录最近 pointermove 的位置和时间，释放时计算真实速度。

3. 可打断
- 任何动画都能被抓住、反向、改目标；不要在过渡期间锁输入。
- 新动画从当前屏幕值开始，不能从逻辑目标值开始。
- 反向时保留速度；2D 运动拆成独立 X/Y 弹簧。
- 手势驱动不要用固定时长 CSS transition/@keyframes。

4. 弹簧参数
- 默认 damping 1.0（临界阻尼，无回弹），response 0.3-0.4s。
- 只有手势本身带速度时才用 damping ~0.8 的轻微回弹。
- 抽屉/Sheet：damping 0.8，response 0.3；移动/画中画：1.0/0.4。
- 用 spring 的 velocity 接住释放速度，避免“砖墙”。

5. 动量投影
- 松手后按指数衰减投影落点：project(v) = (v/1000) * d / (1-d)，d≈0.998。
- 从 projectedEndpoint 选最近吸附点，再把释放速度交给弹簧。

6. 空间与边界
- 从哪进就从哪出；菜单/popover 从触发元素展开，transform-origin 对准触发源。
- 边界用渐进 rubber-band，不要硬停。
- 中间帧要指向最终方向，不要盲目插值。

7. 手势细节
- Tap 按下高亮、抬起提交；约 10px 命中余量；允许拖出取消、拖回恢复。
- 拖动先过约 10px 方向阈值，再 1:1 跟踪；从第一次移动并行识别候选手势。

8. 材质与层级
- 导航/工具栏/Sheet 用半透明 + backdrop-filter，让内容从下方滚过。
- 浅色半透明不要叠浅色半透明；大表面更厚（更强 blur/阴影）。
- 模态配 scrim；非阻塞面板只用材质和位移，不加 scrim。
- 文字在材质上用高对比、稍高字重和字距；不要用 flat gray。
- 用滚动边缘渐隐代替硬分割线；玻璃表面进入时同时动 blur 和 scale。

9. 无障碍
- prefers-reduced-motion：改成短 cross-fade/静态变化，去掉位移、弹簧、视差和回弹。
- prefers-reduced-transparency：提高不透明度、去掉 blur。
- prefers-contrast：近实色背景 + 明确边框。
- 避免全屏移动背景、约 0.2Hz 慢循环和突然明暗跳变。

10. 字体
- 字距随字号变化：大标题负字距（约 -0.02em），正文接近 0。
- 行高随字号反向变化；大标题紧、正文松。
- 用字重+字号+行高共同建立层级，不只靠字号。
- 尊重系统字体和用户字号；间距用 rem/em，不因放大字体破版。

11. 八项设计原则
Purpose（有意图，敢不做什么）、Agency（可控、可撤销）、Responsibility（隐私/安全/防误用）、Familiarity（熟悉隐喻与一致位置）、Flexibility（设备/能力/偏好适配）、Simplicity（删繁，不是极简到难用）、Craft（每个间距/时序/对齐有理由）、Delight（前七项做好后的结果，不是撒花）。

12. 交付检查
- 按下有即时反馈；拖动不脱手；打断不跳变；释放不减速断层。
- 进出路径对称；弹层从触发源出现；边界有阻尼。
- 减少动态、减少透明度、提高对比度三种偏好都可用。
- 大标题字距/行高正确；材质上文字可读；没有无理由的动画。`;

export function defaultPublicSkills(at = new Date().toISOString()): PublicSkill[] {
  return [{
    id: 'skill_apple_design',
    name: 'Apple Design 流体界面',
    category: '产品/文档',
    description: 'Apple WWDC 流体界面、弹簧动效、手势、材质、字体与无障碍规则。',
    content: APPLE_DESIGN_SKILL_CONTENT,
    enabled: true,
    createdAt: at,
    updatedAt: at,
  }];
}
