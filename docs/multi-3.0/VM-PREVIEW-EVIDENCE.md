# VM 运行画面证据

日期：2026-12-06  
VM：Multi-Worker-01  
来宾账号：MultiWorkerDev  
登录方式：Hyper-V 控制台（重启后）  
截图：docs/evidence/vm-multi-worker-desktop.png  
SHA-256：49457014268CBA38D715581A66D5E86DD4F12687267E5A12A3C6A38619665FFA

## 已证明

- VM State = Running
- 来宾桌面真实加载（非模拟截图）
- 账号密码可登录
- 登录后桌面、任务栏、天气组件可见

## 未证明

- 被测软件已在 VM 内启动
- 应用窗口截图/流式预览
- OS 级双项目隔离

## 当前限制

宿主机普通权限无法用 vmconnect 直接交互；RDP 会话未稳定建立。应用启动与自动化输入仍需解决。
