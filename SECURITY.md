# Security Policy

## 官方获取渠道提醒

- MeepSend 的 Windows 安装包仅通过本仓库的 **GitHub Releases** 与 **GitHub Actions** 官方构建产物分发，不设任何第三方镜像站。
- 底层引擎 `nekodrop` 仅应通过官方仓库 [zheznanohana/nekodrop/releases](https://github.com/zheznanohana/nekodrop/releases) 或内置脚本 `scripts/fetch-nekodrop-engine.ps1` 拉取并核验 SHA-256。
- **切勿复制或运行 GitHub Issue 评论区中陌生账号发布的任何 PowerShell / 终端修复命令。**

## 安全边界说明

1. **隐私与防社死**：所有外部来件在会议室大屏点击确认前禁止预览原图，且保存于独立会话临时目录，支持一键清空与超时自动销毁；文件名强制剥离路径穿越字符（`../`）与 Windows 非法字符。
2. **驱动接管边界**：MeepSend 本身不安装自定义内核驱动，AirDrop 模式通过独立进程 IPC 调用 `NekoDropService` 的 UMDF 用户态代理。建议首次部署前先创建 Windows 系统还原点。

## 漏洞反馈

如发现安全漏洞（如路径穿越、IPC 权限绕过、恶意文件名注入等），请勿在公开 Issue 中直接披露可利用细节，请通过 GitHub Security Advisories 私密报告。
