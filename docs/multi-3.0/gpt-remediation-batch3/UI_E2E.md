# 六页面浏览器截图记录

日期：2026-12-02  
方式：Microsoft Edge headless + 隔离数据目录  
状态：**六页面可真实加载；交互 E2E 未做**

## 隔离环境

```text
服务：本机临时 startServer
端口：62897
数据：E:\codex\ui-e2e-data
项目：演示项目（ProjectService 写入隔离 SQLite）
正式 2.2.85：未使用
正式数据库：未使用
```

## HTTP

```text
/workbench.html     200
/projects.html      200
/requirements.html  200
/team.html          200
/results.html       200
/settings.html      200
```

## 截图

| 文件 | 大小 | SHA-256 |
|---|---|---|
| workbench.png | 58,616 | b57a5d1a69b0ac566f12c38fa70ad4a65718870660fff09e9a7b01f703c3f311 |
| projects.png | 44,191 | ef975257051010f17ea3f009aab55f6032205f5653bf5824675f59320497afa1 |
| requirements.png | 57,862 | 68ae66bd3d4f31a81cb9cca7231fcbae20897a8d893511315947cdacdcf114cb |
| team.png | 35,494 | 923cab74a8825c8a6206713e2243473861384cbeb749bb6286662ff4146f7194 |
| results.png | 37,707 | 956e5ef26ffbaa90fa3a315b317228f027586706ec5cfb8b07cf43b64f2a5151 |
| settings.png | 87,496 | f656374ff9690b22464655a1a625a1c0845f77118a2a92286e7b053be9f5cda1 |

截图目录：

```text
docs/multi-3.0/gpt-remediation-batch3/SCREENSHOTS/
```

## 已证明

- 页面能由真实本地服务返回 200。
- 工作台能读取隔离 SQLite 中的真实项目。
- 团队/成果页调用 `/api/v3/projects/:id/team`、`/results`。
- 截图不是静态假数据；工作台显示“演示项目”和 ACTIVE 状态。

## 未证明

- 六页面的点击、创建、审批、下载等交互 E2E。
- Edge headless 只做加载截图，没有 Playwright 断言。
- 团队/成果页当前是空状态，没有真实成员/交付数据截图。
- 设置页仍是旧设置页，未完全接 3.0 Provider/预算 API。

## 结论

```text
六页面加载截图：有
真实交互 E2E：未完成
不能宣称六页面全部产品验收通过
```
