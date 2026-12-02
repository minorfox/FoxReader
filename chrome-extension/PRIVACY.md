# Privacy Policy — FoxReader Connector

**Last updated:** 2026-12-02

FoxReader Connector ("the Extension") is an open-source local companion extension for the [FoxReader](https://github.com/minorfox/FoxReader) desktop application. Protecting your privacy is a core design principle: **the Extension operates strictly on your local device and does not collect, store, sell, or transmit any user data to external or third-party servers.**

---

## 1. Data Collection & Transmission

- **Zero remote collection:** The Extension does **not** include analytics, telemetry, tracking pixels, advertising SDKs, or remote code. No browsing history, personal information, credentials, or documents are ever sent to the developer or any third party.
- **Strictly local loopback transfer:** When you explicitly click the Extension icon or use the right-click context menu to import a paper, the Extension reads the active page's bibliographic metadata (title, authors, publication year, DOI, arXiv ID, venue, source URL) and downloads the target PDF file using your browser's existing session. That data is transmitted **exclusively** to your locally running FoxReader desktop application over the loopback address `http://127.0.0.1:24861` (or your custom local port), authenticated with a local pairing token.

## 2. Local Storage

The Extension uses `chrome.storage.local` solely to store your local configuration on your device:

- Local FoxReader pairing token (`token`)
- Local FoxReader service port (`port`, default `24861`)
- Last selected destination folder ID (`lastFolderId`)

You can clear this data at any time by removing the Extension or resetting its storage in Chrome.

## 3. Permissions Usage

- **`activeTab` & `scripting`:** Used only on demand when you invoke the Extension, to inspect academic citation meta tags on the active tab and, when needed, perform a same-origin fetch fallback for institutional PDFs. No persistent background content scripts are injected into pages.
- **`host_permissions` (`<all_urls>`, `http://127.0.0.1:24861/*`, `http://localhost:24861/*`):** Needed because academic papers and PDFs span thousands of publisher sites, preprint servers, and university library proxies that cannot be statically allowlisted, and to send imported files to the local FoxReader bridge.
- **`storage`:** Saves the local pairing token, port, and last used folder ID.
- **`contextMenus` & `notifications`:** Provides the right-click import action and displays local import status notifications.

## 4. Open Source & Contact

The complete source code of both FoxReader and FoxReader Connector is publicly auditable at:
- Repository: https://github.com/minorfox/FoxReader
- Contact: `lihuang@swufe.edu.cn`

---

# 隐私政策 — FoxReader Connector（中文说明）

**更新日期：** 2026-12-02

FoxReader Connector 是开源桌面端论文阅读器 [FoxReader](https://github.com/minorfox/FoxReader) 的配套本地浏览器扩展。本扩展遵循**纯本地通信、零云端收集**原则：

1. **不收集、不上传任何外部数据**：扩展不含任何埋点、统计、广告或远程加载代码，不会将你的浏览历史、身份信息、配对码或论文文件发送至开发者或任何第三方服务器。
2. **仅在用户主动触发时通过本机回环传输**：仅当你点击扩展图标或右键菜单导入论文时，扩展才会按需提取当前页面的学术元数据（标题、作者、年份、DOI、arXiv ID、期刊/会议与来源链接）并抓取目标 PDF，随后仅通过本机回环地址 `http://127.0.0.1:24861`（配合本地配对码）直接发给本机运行的 FoxReader 客户端。
3. **本地配置存储**：`chrome.storage.local` 仅用于在本机保存 FoxReader 配对码、本地服务端口及上次选择的文件夹 ID，卸载扩展即可完全清除。
4. **开源与联系**：全部源码公开于 [github.com/minorfox/FoxReader](https://github.com/minorfox/FoxReader)，如有疑问请联系 `lihuang@swufe.edu.cn`。
