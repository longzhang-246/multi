'use strict';

(() => {
  const labels = {
    unconfigured: ['未配置', 'Not configured'],
    unverified: ['已配置，未验证', 'Configured, unverified'],
    connecting: ['正在连接', 'Connecting'],
    connected: ['连接成功', 'Connected'],
    auth_failed: ['认证失败', 'Authentication failed'],
    price_blocked: ['价格未配置，验证已拦截', 'Price missing; verification blocked'],
    budget_blocked: ['预算不足，验证已拦截', 'Budget blocked verification'],
    configuration_failed: ['验证配置不可用', 'Verification configuration unavailable'],
    connection_failed: ['API 请求失败', 'API request failed'],
  };
  const details = {
    none: ['', ''],
    environment: ['密钥来源：环境变量。', 'Key source: environment.'],
    windows: ['密钥保存在 Windows；现有运行路径尚未使用此密钥。', 'Key saved in Windows; the existing runtime does not use this key yet.'],
    environment_and_windows: ['运行使用环境变量；Windows 也保存了密钥。', 'The runtime uses the environment key; a key is also saved in Windows.'],
    cli: ['使用独立的 Codex CLI 登录状态。', 'Uses the Codex CLI sign-in state.'],
    local: ['本地模拟服务，仅用于测试。', 'Local simulation for testing.'],
  };
  const verification = {
    model_list: ['启动时仅检查模型列表。', 'Only the model list was checked at startup.'],
    model_call: ['已尝试真实模型请求。', 'A model request was attempted.'],
    cli_login: ['已验证 CLI 登录。', 'CLI sign-in verified.'],
  };
  const t = (pair) => window.studioLocale.phrase(...pair);
  window.studioProviderStatus = {
    label(connection) { return t(labels[connection?.state] || ['状态不可用', 'Status unavailable']); },
    detail(connection) {
      if (!connection) return '';
      const source = t(details[connection.source] || details.none);
      const check = verification[connection.verification];
      const call = connection.modelCallVerified
        ? t(['真实模型调用已验证。', 'Model generation has been verified.'])
        : t(['未验证真实模型调用。', 'Model generation has not been verified.']);
      return [source, check ? t(check) : '', call].filter(Boolean).join(' ');
    },
  };
})();
