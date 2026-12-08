# UI 设计规范（Apple 风格，用于 UI 角色的硬约束）

来源：Apple WWDC 设计演讲（主要是《Designing Fluid Interfaces》）转写成 Web 可执行的规则。

## 1. 响应：杀掉延迟
- 按下即反馈，不等松开：`:active { transform: scale(0.97); transition: transform 100ms ease-out; }`
- 输入路径上不要放无谓的 debounce、定时器、过渡等待。

## 2. 直接操作：1:1 跟手
- 拖拽/滑动手势用 Pointer Events + `setPointerCapture`，元素要粘住手指，并尊重按下时的抓取偏移。
- 记录最近几次 pointermove 的位置与时间，用于松手时算速度。

## 3. 可打断
- 任何时候都能抓住并反向，不要锁输入。
- 打断时从"当前屏幕上的值"开始动画，不要从目标值开始（否则会跳）。
- 手势驱动的不要用 CSS transition / @keyframes；用弹簧。
- 2D 运动拆成独立的 X、Y 弹簧。

## 4. 用弹簧，不用固定时长
- 默认阻尼 1.0（临界阻尼，不回弹）；只有手势带速度时用约 0.8（轻微回弹）。
- 常用：移动/位移 damping 1.0 / response 0.4；抽屉/面板 damping 0.8 / response 0.3。

## 5. 速度衔接
- 松手后动画要以手指的离手速度继续，不能出现"接缝"。
- 归一化速度 = 手势速度 / (目标值 − 当前值)。

## 6. 动量投影
```
project(v, decelerationRate = 0.998) = (v / 1000) * d / (1 - d)
```
用投影点决定落点，再吸附到最近的停顿位。

## 7. 空间一致性
- 从哪进就从哪出（右侧滑入必须右侧滑出）。
- 弹出层从触发它的元素处长出来（transform-origin 指向触发器）。

## 8. 边界阻尼（橡皮筋）
```
rubberband(overshoot, dimension, constant = 0.55)
  = (overshoot * dimension * constant) / (dimension + constant * |overshoot|)
```

## 9. 手势细节
- 点击：按下高亮、松开提交，命中区外扩约 10px，支持拖开取消。
- 拖拽：约 10px 阈值再判方向，之后 1:1。
- 不要用只上报最终状态的事件（如 swipeleft）。

## 10. 帧级流畅
- 只动 transform / opacity；先测量再决定是否加 will-change。

## 11. 材质与层级
- 导航栏/工具条/面板用半透明 + backdrop-filter：
```css
.toolbar {
  background: rgba(255,255,255,0.6);
  backdrop-filter: blur(20px) saturate(180%);
  border-top: 1px solid rgba(255,255,255,0.4);
}
```
- 重的材质分隔结构区，轻的材质突出交互元素；不要把浅色半透明叠在浅色半透明上。
- 大面积用更强模糊 + 更深阴影；小元素用轻材质。
- 模态：表面 + 遮罩 + 背景后退；并行面板只用半透明与偏移，不加遮罩。
- 滚动边缘用渐隐/模糊过渡，不要 1px 硬分割线。

## 12. 多模态反馈
- 因果明确、同一帧触发、只在有意义的时刻用（成功/失败/提交/吸附）。

## 13. 无障碍与减弱动效
```css
@media (prefers-reduced-motion: reduce) {
  .sheet { transition: opacity 200ms ease; transform: none !important; }
}
@media (prefers-reduced-transparency: reduce) {
  .toolbar { background: #fff; backdrop-filter: none; }
}
@media (prefers-contrast: more) { .card { border: 1px solid #000; background: #fff; } }
```
- 避免全屏移动背景、0.2Hz 级缓慢循环、明暗突变。

## 14. 字体
- 字距随字号变化：大标题负字距（约 -0.02em），正文接近 0。
- 行高与字号反向：大标题 1.05，正文 1.5。
- 层级用"字重 + 字号 + 行高"一起做，不只靠字号。
- 默认用系统字体栈；间距用 rem/em，跟随用户字号设置。

## 15. 八条设计原则（判断依据）
1. 目的：想清楚不做什么。
2. 自主：可选、可撤销；只有真正不可逆的破坏操作才弹确认。
3. 责任：隐私按需索取、安全要预判误用。
4. 熟悉：用用户已知的隐喻，保持"长得一样就行为一样"。
5. 灵活：适配不同设备与能力，必要时允许个性化。
6. 简洁不等于极简：删掉不必要，让核心目的突出；先给常用路径，进阶选项收一层。
7. 工艺：每个间距、时长、对齐都要能解释。
8. 愉悦：前七条做对了自然产生，不是撒彩纸。

## 交付时必须包含
- 设计令牌（配色、字号、间距、圆角）
- 响应式断点与布局规则
- 全部状态：空、加载、错误、成功、禁用
- 键盘可达与焦点样式
- 对比度说明（正文 ≥ 4.5:1）
