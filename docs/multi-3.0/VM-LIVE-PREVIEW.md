# VM 实时运行预览证据

日期：2026-12-06  
VM：Multi-Worker-01  
来宾：MultiWorkerDev  
画面：Windows 桌面 + 记事本窗口  
抓取：Hyper-V GetVirtualSystemThumbnailImage  
页面：/vm-preview.html（每 2 秒刷新）  
证据 PNG：docs/evidence/vm-notepad-live-preview.png  
SHA-256：2BCB3953415CB8EFAA5F585C20629ED101D91B4C4EDDEECC13E18282F1E9629E

## 已验证

- 真实 VM 帧缓冲，不是宿主模拟截图
- 页面能从 dashboard/vm-preview.png 读取
- 抓屏进程每 2 秒更新文件，SHA 会变化
- VM 内真实应用窗口（记事本）可见

## 限制

- 页面为只读预览，不提供远程控制
- 预览不绑定某个 Job 的产物，只展示节点当前桌面
