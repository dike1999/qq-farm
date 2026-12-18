# QQ农场智能助手（Electron 桌面端）

[![release](https://img.shields.io/github/v/release/dike1999/qq-farm)](https://github.com/dike1999/qq-farm/releases)

Electron 壳负责启动本地 `server`、等待健康检查通过，再用窗口加载 `client` 页面。
三块代码各司其职：

- `electron/`：主进程与 preload。负责拉起/关闭 server、选端口、创建窗口。
- `server/`：Express + Socket.IO 后端，同时静态托管 `client/dist`。
- `client/`：Vue 3 + Vite 前端，生产构建产物由 server 直接提供。

## 目录结构

```text
qq-farm/
├── electron/          # Electron 主进程（main.ts / preload.ts）
├── server/            # 本地后端（入口 client.js，默认端口 3007）
├── client/            # Vue 前端（构建输出 client/dist）
├── dist-electron/     # esbuild 产物（main.cjs / preload.cjs）
└── electron-builder.json5
```

## 开发

```bash
# 安装依赖（三个 package.json 彼此独立）
npm install
npm --prefix server install
npm --prefix client install

# 方式一：构建前端后，由 Electron 一并拉起后端并打开窗口
npm run build:client
npm run dev

# 方式二：前端使用 Vite 热更新（后端仍由 Electron 拉起）
npm run dev:client            # 终端 A，5173 端口
QQFARM_RENDERER_URL=http://localhost:5173 npm run dev   # 终端 B
```

开发模式下若 `3007` 端口已有健康的后端在跑，Electron 会直接复用它，不会重复启动。
运行数据默认仍写入 `server/data`，与单独跑 `npm --prefix server start` 一致。

## 构建安装包

```bash
npm run build      # 前端构建 + Electron 构建 + electron-builder
```

产物在 `release/<version>/`。打包时：

- `dist-electron` 进 asar；
- `server`（`scripts/stage-server.mjs` 生成的生产依赖副本，含 `src`、`gameConfig`）与 `client/dist` 走 `extraResources`，
  在应用内分别位于 `Resources/server` 与 `Resources/client/dist`；
- `server/data`、`logs`、`test`、`docs` 不进入安装包。

打包后运行数据写入 `app.getPath('userData')/data`，可用 `FARM_DATA_DIR` 覆盖。

## 发布流程（GitHub Actions）

推送到 `v*` 标签会触发 [.github/workflows/release.yml](.github/workflows/release.yml)：

1. `macos-latest` 构建 macOS arm64 的 dmg 与 zip（ad-hoc 签名，未公证）
2. `windows-latest` 构建 Windows x64 的 NSIS 与 zip
3. 两个平台都成功后创建 GitHub Release 并上传产物

也可以手动 `workflow_dispatch` 只验证打包，不创建 Release。

版本号从 `0.0.1` 开始，按补丁位递增：

```bash
npm version patch --no-git-tag-version
git add package.json package-lock.json
git commit -m "chore: release 0.0.2"
git push
git tag v0.0.2
git push origin v0.0.2
```

只有在明确决定发版时才打 tag；不做跨大版本跳变。

## 运行时约定

- Electron 使用自身二进制加 `ELECTRON_RUN_AS_NODE=1` 启动 `server/client.js`，不依赖系统 Node。
- 服务只监听 `127.0.0.1`，局域网无法访问。
- 开发态固定端口 `ADMIN_PORT`（默认 `3007`），被占用时明确报错；打包态使用随机端口（`20000–39999`），显式设置 `ADMIN_PORT` 时仍按固定端口处理。
- 关闭窗口隐藏到托盘，服务继续运行；托盘菜单「退出」才结束应用。不支持两开（单实例锁）。
- 外部链接交给系统浏览器打开，应用内只允许加载本地服务地址。
