## 改动说明

- [ ] 简述本次 PR 解决的问题或新增的能力

## 合规与验证清单

- [ ] 新增代码遵循 `GPL-2.0-only`（无 GPL-3.0 / 纯 Apache-2.0 静态链接冲突）
- [ ] 未提交任何 `.exe`、`.dll`、Wi-Fi 固件二进制或临时锁文件
- [ ] 前端通过 `cd ui && npm run build`
- [ ] Rust 协调器通过 `cargo test --manifest-path crates/meepsend-coordinator/Cargo.toml --all-targets`
