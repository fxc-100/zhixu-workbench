# Zotero 与 DeepL 接入

## Zotero 网页库

1. 将需要的文献同步到 Zotero 网页库。
2. 在 [Zotero 密钥管理](https://www.zotero.org/settings/keys) 创建 API 密钥，授予个人文献库读取权限。
3. 在工作台的图书馆点击「连接 Zotero」，填入密钥并点击「验证并连接」。
4. 搜索并勾选题录，点击「加入图书馆」。工作台按 DOI 或题名跳过重复题录。

本机工作台也可选「本机 Zotero」，读取同一台电脑中已启动且允许本机应用通信的 Zotero。接入只读取个人文献题录。

## DeepL 阅读翻译

1. 从 [DeepL 密钥管理](https://www.deepl.com/en/your-account/keys) 获取 DeepL API Free 或 Pro 密钥。
2. 打开「设置 → 阅读翻译」或 PDF 阅读器「翻译选文 → 配置 DeepL」，粘贴密钥并点击「验证并连接」。连接时会检查账户用量。
3. 在 PDF 阅读器粘贴原文，选择目标语言并点击「翻译」。原文会发送至 DeepL，并可能消耗账户额度。

账号密钥保存在当前标签页会话。刷新页面可继续使用，点击「断开连接」可清除已保存的密钥。已有本机启动配置可继续使用环境变量 `DEEPL_API_KEY`。

## 服务端部署

其他用户通过 HTTPS 打开工作台并分别输入自己的 API 密钥。部署应使用 `WORKBENCH_DISABLE_LOCAL_INTEGRATIONS=1`，并确保反向代理将 `/api/integrations/cloud/` 转发至工作台服务。部署示例保留现有访问认证和限流。
