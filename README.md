# 拾光 · ChatShelf

[**打开拾光介绍页**](https://shiguang.gyq-me.top/) · [试试搜索和日期筛选](https://shiguang.gyq-me.top/#demo) · [下载源码包](https://shiguang.gyq-me.top/shiguang.zip)

拾光是一款 macOS 桌面应用。点击桌面上的小猫，在 Google Chrome 中搜索这台 Mac 的 Codex 会话，选中一条记录后可以直接回到 Codex 继续聊天。

[![点开拾光小猫，翻翻示例会话](site/preview.png)](https://shiguang.gyq-me.top/)

## 安装

准备一台运行 macOS 13 或更新系统的 Mac，安装 Google Chrome 和 Codex 桌面客户端。先在 Codex 中创建一条本地会话。

1. 安装 Xcode Command Line Tools。已经安装 Xcode 或开发工具的用户可以跳过这一步。

   ```sh
   xcode-select --install
   ```

2. 安装带有 `compression.zstd` 的 Python 3.14。使用 Homebrew 时可运行以下命令。

   ```sh
   brew install python@3.14
   ```

3. 用 Git 克隆仓库并启动拾光。如果已经下载了源码包，在解压后的文件夹里打开终端，只运行最后一行即可。

   ```sh
   git clone https://github.com/guoyunquan/shiguang.git
   cd shiguang
   make run
   ```

   该命令会在当前 Mac 编译、签名并启动 `~/Applications/拾光.app`。如果 Python 安装在其他位置，可以指定解释器。

   ```sh
   make run PYTHON="/path/to/python3.14"
   ```

4. 点击桌面上的小猫或菜单栏猫头像，打开会话库。以后可以直接启动应用。右键小猫可隐藏桌宠、重置位置、设置登录时启动或退出。

## 回看会话

- 按 `⌘ K` 聚焦搜索框，可搜索标题、正文、项目、标签和链接片段。多个关键词用空格隔开。
- 同一会话只占一张卡片。点击今天、昨天、前天的时间标记查看当天消息。悬停在日历按钮上可查找更早的聊天日期。
- 展开侧栏「按日期」切换月份。筛选后的数字表示匹配数和当天总数。使用「在全部会话中搜索」可以保留关键词并解除范围限制。
- 点击星标收藏。点击卡片上的加号设置标签。自动标签按标题和提问中的关键词生成，每条会话都可以单独调整。
- 点击「在 Codex 打开」通过 `codex://threads/…` 打开对应会话。日期和关键词定位在拾光中完成。

## 本机数据

拾光通过只读 SQLite 连接读取当前用户的 `~/.codex/state_*.sqlite` 和 `thread_history_*.sqlite`。缺少消息索引时，尝试从会话文件读取普通或 Zstandard 压缩的 JSONL 记录。实际可读范围取决于本机 Codex 的数据格式及同步情况。

搜索在本机内存中匹配原文。页面会遮住链接参数和部分常见认证字段，分享截图前仍需检查聊天内容。网页与本地服务通过 `http://127.0.0.1:47321/` 通信，退出拾光后服务停止。

标签和收藏写入 `~/Library/Application Support/ChatShelf/labels.sqlite`。桌宠位置和显示设置使用 macOS 用户偏好。每位使用者在自己的 Mac 上构建应用，读取自己的本地记录。

## 更新和排查

- 更新前先从菜单栏退出拾光。获取新版源码后再次运行 `make run`。Python 路径变化时也需要重新构建。
- 如果页面打不开，检查端口 47321 是否已占用。可以运行 `make check` 核对构建工具和 Python 依赖。
- 如果页面提示找不到会话库，检查 Codex 是否已在当前用户下保存本地会话。使用自定义数据目录或其他数据库结构的客户端可能需要适配。
- 卸载时退出拾光并移除 `~/Applications/拾光.app`。如需保留分类，请备份标签数据库。

## 源码结构

- `ChatShelf.swift` 管理桌宠、菜单栏和本地服务进程。
- `library.py` 读取和检索会话，管理标签及收藏。
- `server.py` 提供本地网页和查询接口。
- `web/` 包含界面、像素插图及图标。Lucide 图标的许可说明见 [lucide-LICENSE.txt](web/lucide-LICENSE.txt)。
- `site/` 是公开介绍页，用虚构的对话演示搜索、筛选和收藏。运行 `make site` 后可在 `build/site/` 预览静态文件。发布时可用 `git archive --format=zip --prefix=shiguang/ -o build/site/shiguang.zip HEAD` 生成下载包。桌面应用的构建和运行都不依赖这个站点。
