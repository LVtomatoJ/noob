# 开启 iPhone 推送

iPhone App 关着的时候，也能收到需要你处理的事；有两三个选项的卡片，可以直接在通知上回答。代码已经带好，还差 Apple 账号里的三样东西，只有 App 的主人能做：给 App 打开推送能力、换一份描述文件、建一个推送密钥。

没做完之前一切照旧：不推送，也不报错。App 开着时仍然发系统通知，设置里写着“推送还没设置好”。

## 1. 给 App 打开推送能力

[Apple Developer](https://developer.apple.com/account/resources/identifiers/list) › Identifiers › `com.lvtomatoj.noop`，勾上 **Push Notifications**，保存。那里的 Certificates 不用管，这里用的是密钥。

保存之后，原来的描述文件会失效。做完第 2 步之前不要打 `v*` 标签。手机上已经装好的版本不受影响。

## 2. 换描述文件

1. 同一处的 Profiles，打开这个 App 的 App Store 描述文件，点 Edit，证书还选原来那张发布证书，保存后下载。
2. 换掉 GitHub 环境 `testflight` 里的 `IOS_PROFILE`：

```bash
base64 < 下载的文件.mobileprovision | gh secret set IOS_PROFILE --env testflight -R LVtomatoJ/noob
```

证书和其他密钥都不用动。

## 3. 建推送密钥

1. 同一处的 Keys，点 **+**，勾上 **Apple Push Notifications service (APNs)**。点 Configure，环境选 **Production**（或 Sandbox & Production）；限定范围的话，选 `com.lvtomatoj.noop`。
2. 下载 `AuthKey_….p8`。**只能下载一次**，和其他密钥放在一起保存，不要放进任何仓库。
3. 记下这个密钥的 Key ID，和 Membership 页上的 Team ID。都是 10 位。

它和上传 TestFlight 用的 App Store Connect 密钥不是同一个，不能互换。

## 4. 交给 Worker

在登录过 wrangler 的机器上：

```bash
bunx wrangler secret put APNS_KEY --name noop < AuthKey_….p8
bunx wrangler secret put APNS_KEY_ID --name noop
bunx wrangler secret put APNS_TEAM_ID --name noop
```

后两条会等你粘贴。也可以在 Cloudflare 控制台里填：Workers › `noop` › Settings › Variables and Secrets，类型选 Secret。

马上生效，以后部署也不会丢。三个要齐，少一个就等于没有。

## 5. 出一个新版本

Worker 要先是带推送的版本：合并到 `main` 后它会自己部署。然后打一个新的 `v*` 标签。

`testflight` 任务的日志里应该有一行 `push notifications: production`。如果写的是 `not in this profile`，说明第 2 步的描述文件不对，这个版本能用，只是收不到推送。

## 6. 在手机上试

1. 从 TestFlight 更新，打开 App，到 设置 › 通知，开启通知。
2. 状态应该是“已开启”。如果是“推送还没设置好”，见下表；补好之后要完全退出 App 再打开。
3. 点“发送测试通知”，再把 App 关掉，等下一张卡片。
4. 长按卡片的通知，会出现 A、B（或 C）按钮，每个字母的意思写在通知正文里。锁屏时会先要面容 ID 或密码。

| 看到的 | 原因 |
|---|---|
| 推送还没设置好 | 描述文件没有推送能力、Worker 上缺密钥，或 Worker 还是旧版本 |
| `HTTP 403 InvalidProviderToken` | Key ID、Team ID 和 `.p8` 对不上 |
| `HTTP 400 TopicDisallowed` | 密钥限定了别的 App |
| `HTTP 400 BadDeviceToken` | 密钥只能用于 Sandbox，或装的不是 TestFlight 版本 |
| `HTTP 0` 或 5xx | Worker 连不上 Apple，过一会儿再试 |
| “你的回答没有送到” | 手机没网；这张卡片已经在别处用这条通知答过；超过三天；或手机的网络不在 IP 白名单里 |

设了 IP 白名单（`HUB_ALLOW_IPS`）的话，用手机流量按按钮会被挡住，推送本身不受影响。

## 换密钥、停用

- 换密钥：在 Apple 那里建新的，重做第 4 步，再撤销旧的。之前发出的通知上的按钮会失效，请打开 App 回答。
- 停用：删掉 Worker 上的三个密钥就行，`bunx wrangler secret delete APNS_KEY --name noop`，另外两个同样。
