# 实施代理 brief

派实现子代理前的固定上下文包。目标是把探索成本前置到控制者，代理只做实现；参考本轮的教训，实施代理合计 token 成本远高于必要的读文件量。

## `/implement-spec` 主代理边界

派票前确定范围、定向验证与停止条件。模型按用户指定或仓库默认选择，失败如实报告，不自行换模型。

派出后直到收到阻塞或完成报告，主代理只等待、查看该子代理会话或询问进度。不得查看文件、Git 差异或时间戳推断进度，不改工作区，不重复调查、实现或跑测试。静默不代表失败。

收到阻塞报告只协助解除所报阻塞，恢复工作后继续等待。收到完成报告再核对交付与验收，按评审结论返工或推进下一票。

## 必读指针

- 规格与票据（issue 编号，必要时本地 SPEC）
- `GLOSSARY.md`（术语）
- 根 `AGENTS.md` 及其按任务指向的参考小节（只加载命中内容）
- `docs/agents/workflow.md`（阶段门）
- 涉及测试、截图、原生窗口或探针时，读 `docs/agents/verification.md` 的相应小节

## 白名单

控制者在 brief 里列出允许修改的文件。代理不读白名单外的源码；需要额外文件时先回报，不要自行扩大范围。

## 验证上下文

- 提供候选基线、既有证据位置、定向命令及预期观察，说明哪些输入已验证且没有改变。
- 明确前台限制与独立资料目录；默认 headless／隐藏方式，不让子代理自行显示窗口、操作 OS 键鼠或停止用户进程。
- 新探针先跑最小完整样本、逐项保存，再扩大范围。部分失败只补缺失证据，遵循验证指南的复用条件。

## 工作方式

- 先调用 `tdd` 技能，红 → 绿。
- 每完成一个可提交单元就 commit（显式路径，信息带票号）。
- 分支纪律：从集成分支建票分支；每次 commit 前确认当前分支不是集成分支。
- 定向测试命令写在 brief 里；不跑全量 verify（留给收口票）。
- 硬停止条件：时间或上下文到点，就提交 WIP 并报告分支、HEAD、实跑测试、剩余工作。

## worktree 与依赖

隔离 worktree 没有 `node_modules`。二选一：

- **主工作树串行**：简单，推荐单人会话；在当前检出建票分支直接做。
- **隔离 worktree + 目录 junction**：Windows 下把主检出的 `node_modules` 链接进来（`cmd //c mklink /J node_modules <主检出>\node_modules`）。

不要在 worktree 里重新 `npm install`：Electron / Playwright 下载会吃掉大部分时间预算。

**Windows 工作树清理**：先用 `scripts/cleanup-worktree.ps1 -AuditRoot <工作树父目录>` 只读盘点注册工作树、未注册仓库候选和链接目标。再用 `scripts/cleanup-worktree.ps1 -WorktreePath <绝对路径> -WhatIf` 预检单个目标，检查输出后再执行同一命令并确认。脚本只接受已注册、非 main、内容干净的工作树。除指向已注册 main 依赖目录的根级 `node_modules` junction 外，遇到未跟踪／忽略内容、实体 `node_modules` 或任何未识别 reparse point 都会停止。脚本先拆除已核验的 junction，再以非 force 模式移除工作树，并复核主依赖与 Electron 运行时。`-DeleteBranch` 可选，使用 `git branch -d`，未合并分支会保留。不要绕过检查使用 `git worktree remove --force`。

历史事故说明：Git 递归移除工作树曾穿透 junction 并清空主检出的 `node_modules`。孤儿工作树也可能持有 junction，所以清理前要只读检查工作树父目录的 reparse point。恢复依赖时运行 `npm ci`；Electron 43 不在安装阶段下载运行时，需再运行 `node node_modules/electron/install.js`（或首次使用 Electron CLI 触发懒下载），然后运行 `npm run check:electron-runtime`，检查通过后再启动应用。`npm.cmd rebuild electron` 不会下载缺失的运行时，不要把它当作修复。若下载受阻，可为当前命令设置已确认可达的 Electron 镜像，不写入项目配置。此前出现过 Low 完整性标签导致 Electron GUI 初始化失败，重装或手动解压后按 [Windows 运行参考](windows-runtime.md) 检查 Electron 与 GPU DLL 标签。Node 模式版本输出不能替代真实 GUI 启动验收。

## 报告

报告分支、HEAD、未提交改动与范围、实跑命令和退出码、证据位置、未覆盖项及剩余工作。阻塞时附原始错误摘要和所需协助。未完成不得声称完成。
