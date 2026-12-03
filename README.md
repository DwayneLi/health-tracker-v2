# 健康追踪 · Windows 家庭版

`home/windows-tailscale` 使用 Windows 上的 Excel 存储，由 Tailscale Serve 向家庭设备提供 HTTPS。两部手机首次打开时各选一个成员，浏览器会记住选择，顶部可随时切换。允许访问该站点的设备能操作两份数据，因此请把 Serve 的访问权限限制在家庭设备或成员。云端代码保留在 `master`。

## Windows 启动与验证

1. 在 Windows 打开本分支的项目目录。已有另一套运行中的服务时，用另一个目录和端口，保留原服务。
2. 使用已安装的 Node.js（最低 20.9）和 pnpm，依次运行以下 PowerShell 命令。首次验证用空测试目录，和日常记录分开。

   ```powershell
   $env:HEALTH_DATA_DIR = Join-Path $env:LOCALAPPDATA "HealthTracker\validation"
   pnpm install --frozen-lockfile
   pnpm run build
   pnpm exec next start -H 127.0.0.1 -p 3100
   ```

3. 本机打开 `http://127.0.0.1:3100`，确认页面能选择「跳哥」「太太」。Windows 上另开 PowerShell，运行 `tailscale serve 3100`，根据提示启用私有 HTTPS，保持窗口运行。两部开启 Tailscale 的手机打开命令显示的同一个 HTTPS 地址。只通过 Serve 访问，不使用 Funnel，也不用为 Next.js 开入站端口。
4. 在测试目录中使用合成值验证。两部手机各选一个人，在体重页录入同一个日期、不同数值，切换角色和重新打开页面，核对两份记录。快捷指令配置见 [搭建指南](shortcuts/搭建指南.md)，可先用手填的合成值测试，工作簿验收后再换为健康样本。
5. 正式使用时，停止测试实例，把 `HEALTH_DATA_DIR` 指向专用的 Windows 本地目录，再以相同方式启动。先备份已有工作簿；如需承接历史文件，分别放入 `health_data.xlsx`（跳哥）和 `health_data_family.xlsx`（太太）。缺少文件时应用会创建空工作簿。云端历史不会自动迁移。请只运行一个实例写该目录，并在 Excel 中关闭这两个文件后再同步。

如果手机打不开页面，先在 Windows 检查本机地址能否打开，再运行 `tailscale serve status` 核对端口和 HTTPS 地址。需要保持电脑开机并且应用在运行，才能从手机访问。

本地测试可运行 `node --test tests/*.test.cjs`。测试用临时工作簿，不访问在线接口。
