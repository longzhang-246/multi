# Multi-AI Studio 1.0.0 Windows 使用说明

## 安装和启动

1. 核对安装包同目录的 SHA256。可在 PowerShell 运行 `Get-FileHash -Algorithm SHA256 .\Multi-AI-Studio-1.0.0-win-x64.msi`，比较输出与校验文件。
2. 双击 MSI，安装到当前 Windows 用户。安装完成后从开始菜单打开 Multi-AI Studio。
3. 首次启动可完成引导或跳过。在“我的项目”创建项目，在“设置”配置 Provider、模型及 Agent。
4. 在“人工协作”审核并批准计划及每个任务，再点击执行。运行页可暂停、恢复、取消，或打开高级详情查看 Git Diff、日志和用量。
5. “设置 → 新手引导”提供 Scripted 演示，可先用它验证本机执行链路。

此版内置 Windows x64 Electron、Node.js、npm、Git 以及进程监管组件。安装目录默认位于当前用户的 LocalAppData。配置、审计、项目与工作区放在用户数据目录的 `studio` 下，典型路径为 `%APPDATA%\Multi-AI Studio\studio`。项目中已有的源码也应按自己的 Git 流程保护。

## 配置与维护

- Windows DPAPI 以当前用户为范围保存设置中的 API Key，界面只显示脱敏提示。更换 Windows 帐号或机器后应在目标机器重新配置凭据。
- 本轮本地验收使用 Scripted。真实适配器仍从对应进程环境读取运行凭据，设置页的配置测试为本地结构测试。
- 软件可保留后台 Supervisor 及活动任务。升级前先处理活动任务并关闭程序，备份用户数据目录。卸载从 Windows“已安装的应用”进行，安装器的卸载范围为程序文件和快捷方式。
- 安装包未签名。此交付提供独立 SHA256 校验。
