# 打开 Apple Watch 应用

iPhone 上的 Noob 可以把会话交给配对的手表。手表上能回答待决定的卡片、勾选批准一批提案、看任务、重试失败的任务、用听写交代一件事；表盘复杂功能和智能叠放显示待答数量。代码已经带好，还差 Apple 账号里的几样东西，只有 App 的主人能做。

没做完之前一切照旧：TestFlight 仍只装 iPhone 应用，手表上看不到 Noob，也不报错。

## 1. 建标识和 App Group

[Apple Developer](https://developer.apple.com/account/resources/identifiers/list) › Identifiers：

1. 点 **+**，选 **App IDs** › **App**，Bundle ID 填 `com.lvtomatoj.noop.watchkitapp`，描述填 Noob Watch。Capabilities 勾上 **App Groups**，保存。
2. 再点 **+**，同样建 `com.lvtomatoj.noop.watchkitapp.widget`，也勾上 **App Groups**。
3. 左侧 **App Groups**，点 **+**，Identifier 填 `group.com.lvtomatoj.noop`，保存。
4. 打开上面两个 Watch 标识，Edit › App Groups › Configure，勾上 `group.com.lvtomatoj.noop`，保存。

iPhone 应用 `com.lvtomatoj.noop` 不用加这个 Group：会话走 WatchConnectivity，不走共享文件夹。

## 2. 做两份描述文件

同一处的 Profiles，点 **+**：

1. **App Store Connect**，App ID 选 `com.lvtomatoj.noop.watchkitapp`，证书选现在 TestFlight 用的那张发布证书，保存后下载。
2. 同样为 `com.lvtomatoj.noop.watchkitapp.widget` 做一份。

iPhone 那份描述文件不用换。

## 3. 交给 GitHub

在登录过 `gh` 的机器上：

```bash
base64 < watch.mobileprovision | gh secret set IOS_WATCH_PROFILE --env testflight -R LVtomatoJ/noob
base64 < watch-widget.mobileprovision | gh secret set IOS_WATCH_WIDGET_PROFILE --env testflight -R LVtomatoJ/noob
```

证书和其他密钥都不用动。少一份，打 `v*` 标签时就只签 iPhone 应用，日志里会写 `watch: skipped`。

## 4. 出一个新版本

合并到 `main` 之后打一个新的 `v*` 标签。`testflight` 任务的日志里应该有 `watch: signed`。从 TestFlight 更新 iPhone 应用，手表会装上 Noob。先在 iPhone 上打开并登录，再抬腕打开手表上的 Noob。

推送到 iPhone 的通知会照常出现在手表上；有两三个选项的卡片，按钮仍是原来的 A、B、C。

设了 IP 白名单（`HUB_ALLOW_IPS`）的话，手表用自己的蜂窝网络时可能被挡住，和手机流量同一条规则。

## 多久读一次数据

- 打开手表应用或抬腕回到它时读一次，每次两个请求；半分钟内不重复读。答完一张卡片再读一次。应用里没有定时轮询。
- 表盘上的数字每半小时自己读一次，一天最多 48 个请求。所以在手机上答完以后，表盘最多晚半小时变。
- 两者都不写数据库。`test/budget.test.ts` 按一天看 100 次算进了每日额度。

## 在模拟器里看

```bash
scripts/embed-watch.sh /tmp/Noob.app watchsimulator
xcrun simctl boot "Apple Watch Series 12 (46mm)"
xcrun simctl install booted /tmp/Noob.app/Watch/NoobWatch.app
xcrun simctl launch booted com.lvtomatoj.noop.watchkitapp -demo -screen decisions
```

`-demo` 只用仓库里的演示数据，不连真实服务器。`-screen` 可以是 `decisions`、`decision`、`tasks`、`task`、`compose`、`widget`。
