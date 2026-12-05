---
name: update-bilibili
description: 适配哔哩哔哩 Windows 官方安装包的新版本：下载并校验安装包、更新版本号与 CHANGELOG、重新解包注入、修复压缩代码中的变量名补丁，并跑 E2E 验证。用户说“适配最新版安装包 / 更新 bilibili 版本”时使用。
---

# 适配 bilibili 最新安装包

上游安装包地址固定、内容滚动更新：

```
https://dl.hdslb.com/mobile/fixed/bili_win/bili_win-install.exe
```

版本号用 exiftool 读取，形如 `1.21.0.5282`（前三段通常与 `app/package.json` 的 `version` 一致，第四段是上游构建号）。

## 流程总览

1. 下载安装包并用 exiftool / MD5 校验版本与完整性。
2. 更新 `conf/bilibili_version`、`package.json`、`CHANGELOG.MD`。
3. 替换 `cache/bili_win-install.exe`，运行 `tools/setup-bilibili.sh` 重新解包、解密、注入、构建。
4. 检查 `tools/fix-other.sh` 里针对压缩变量名的补丁是否仍命中；不命中就改成新变量名并重跑 setup。
5. `pnpm run test:e2e` 验证（CI 用 `xvfb-run -a`，本机有桌面可直接跑）。

## 1. 下载与校验

```bash
curl -sIL "https://dl.hdslb.com/mobile/fixed/bili_win/bili_win-install.exe" | head -20
# 记下 content-length 与 content-md5（base64）

mkdir -p /tmp/bili_new
7z x -y cache/bili_win-install.exe \
  -o/tmp/bili_new '$PLUGINSDIR/app-64.7z'
7z x -y '/tmp/bili_new/$PLUGINSDIR/app-64.7z' -o/tmp/bili_new resources

exiftool -S -ProductVersionNumber cache/bili_win-install.exe
```

下载注意事项（实测经验）：

- CDN 是 Tengine + OSS，单连接 `wget -c` 容易在十几 MB 处卡死；直接 `curl` 整文件也可能中途退出。
- 用 `curl -r start-end` 分块下载（8 MiB/块）最稳；**并发不要超过 4**，超过会返回 403，错误响应体只有 238 字节的 HTML。
- 每块下完检查大小，失败块单独重试；最后 `cat part_* > 文件` 拼装。
- 拼装后必须校验：文件大小 == `content-length`，`md5sum` 的十六进制 == `content-md5` 的 base64 解码结果。

## 2. 更新版本号

先看仓库已有 tag，决定发布序号（`-N` 递增，不要复用已发布序号）：

```bash
git tag --sort=-creatordate | head
```

需要改的文件（参考历史 commit `update: bilibili to vX`）：

| 文件 | 改动 |
| --- | --- |
| `conf/bilibili_version` | 只写完整上游版本，如 `1.21.0.5282`，无换行习惯 |
| `package.json` | `version` 改成 `1.21.0-2` 这类发布版本 |
| `CHANGELOG.MD` | 顶部新增一节，并写 `bilibili: update to v1.21.0.5282` |

`tools/update-bilibili.sh` 会校验 `cache/bili_win-install.exe` 的版本与 `conf/bilibili_version` 完全一致，不一致直接退出。

> 顺序很重要：**先改 `package.json` 再跑 setup**。`dist/inject/index.js`（会复制成 `app/app/index.js`）在构建时把 `build meta: version=...` 写死；先跑 setup 后改版本会导致包内版本与配置不一致。

## 3. 跑解包/注入流程

```bash
mv cache/bili_win-install.new.exe cache/bili_win-install.exe   # 覆盖旧缓存
bash tools/setup-bilibili.sh
```

它依次做：

- `tools/update-electron.sh`：按 `conf/config.json` 解压 Electron 到 `electron/`（缓存命中则跳过下载）。
- `tools/update-bilibili.sh`：版本校验 → 从安装包提取 `resources/` → 把结果留在 `tmp/bili/resources`。
- `tools/fix-other.sh`：`asar e` 解包 → `app-decrypt.js` 解密 `.biliapp` → `js-decode.js` 还原 app.js → 屏蔽检测补丁 → 把 `res/scripts/inject-*.js` 拼进 bridge/inject/core/preload → `asar p` 重新打包。
- `tools/extension.sh`：构建扩展和注入脚本，复制到 `app/extensions`、`app/app/index.js`。
- 最后把 `tmp/bili/resources/*` 移到 `app/`。

产物 `app/`、`cache/`、`electron/`、`tmp/` 都在 `.gitignore` 中，不要提交。

## 4. 适配压缩变量名（每次升级最可能坏的一步）

`tools/fix-other.sh` 里“屏蔽检测”用 sed 改一段平台校验，防止 Linux 上被判成非 mac/win 而退出。上游每次重新压缩，变量名会变（历史：`dj` → `k0` → `k9` → `mn`）：

```bash
grep -lr 'if (!mn' --exclude="app.asar" .          # 命中的文件
sed -i 's#if (!mn#if(false\&\&!mn#' "app/main/app.js"
```

新版本跑完 setup 后检查是否命中：

```bash
grep -c 'false&&!mn' app/app/main/app.js           # 期望 1
```

若为 0，在解密后的 `app/app/main/app.js` 里找平台判断原文：

```bash
grep -o '.\{120\}=== "win".\{160\}' app/app/main/app.js | head
```

目标形态类似：

```js
var mm = cp, mn = dQ && mm === "mac" || dP && mm === "win";
if (!mn && !dS) { ... "警告6" ... "错误代码：021" ... }
```

把 `tools/fix-other.sh` 中的 `mn` 全部换成新变量名，再重跑 `bash tools/setup-bilibili.sh`。

注意：

- 不要用 `if (!XX)` 做精确匹配，新代码常是 `if (!mn && !dS)`；sed 只需匹配 `if (!mn` 前缀。
- 同脚本里针对 `if (!jT` 的一行是历史遗留，近期版本已不再命中，`sed` 不报错、可忽略；如果确认新版本没有对应逻辑，可顺手删除。

## 5. 验证

```bash
pnpm run test:e2e
```

- 会先 `tsc -b && vite build`，再跑 `tests/e2e/startup.test.ts`（2 个用例：主窗口启动、播放器 core.js token）。
- 无桌面环境时用 CI 的方式：`xvfb-run -a pnpm run test:e2e`。
- 需要 `electron/electron` 已由 setup 解压好；测试会访问 `bilipc.bilibili.com`，失败时先确认网络。
- 期望结果：`Test Files 1 passed`、`Tests 2 passed`。

额外自检：

```bash
grep -c 'false&&!mn' app/app/main/app.js   # 1
grep -c '<新 package.json 版本>' app/app/index.js   # 1，版本已写进注入脚本
grep -o '"version": "[^"]*"' app/app/package.json   # 上游版本，如 1.21.0
```

`pnpm run lint` 目前对生成代码（`res/electron.d.ts`、`src/extension`、`src/inject`）有大量历史报错，CI 不跑 lint，不要把它当作本次适配失败。

## 6. 提交约定

历史提交信息统一为：

```
update: bilibili to v1.21.0.5282
```

正常只改 `conf/bilibili_version`、`package.json`、`CHANGELOG.MD`、`tools/fix-other.sh` 四个文件。发布时再打 `v<package.version>` tag；用户没有明确要求时不要自动提交或打 tag。
