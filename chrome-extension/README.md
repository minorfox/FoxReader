# FoxReader Chrome Connector (MV3)

在 Chrome / Edge 中一键抓取论文 PDF 与学术元数据，直接导入本地运行的 **FoxReader** 桌面端。

## 安装步骤（免商店本地加载）

1. 启动桌面端 **FoxReader**，打开左上角/右上角 **「设置」** → 在 **「Chrome 浏览器插件连接」** 中点击 **「复制配对码」**（默认监听本机 `127.0.0.1:24861`）。
2. 在 Chrome 地址栏打开 `chrome://extensions/`（Edge 打开 `edge://extensions/`），开启右上角 **「开发者模式」**。
3. 点击 **「加载已解压的扩展程序」**，选择本仓库的 `chrome-extension/` 文件夹。
4. 点击浏览器工具栏的 FoxReader 插件图标，粘贴配对码即可使用。

## 支持场景

- **直接打开的 PDF 页面**：直接一键导入到指定文件夹。
- **arXiv / OpenReview / ACL Anthology / Hugging Face Papers / 含 Google Scholar Meta 标签的期刊页面**：自动提取 PDF 直链、标题、作者、年份、DOI、arXiv ID 与期刊/会议信息。
- **任意网页上的 PDF 链接**：在链接上右键 → **「导入 PDF 到 FoxReader」**。
- **校园网 / 机构订阅论文**：借助浏览器当前 Cookie 抓取 PDF 字节流再传给 FoxReader，避免外链 403。
