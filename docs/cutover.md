# 把正在运行的 Noop 换到这一版

给已经在用 Noop、要换到这一版（Noob，用技能代替角色）的人看。照着做，不丢东西，也不会重复执行。

先记住三件事：

1. **合并到 `main` 就等于开始切换。** 每台机器都会自己跟着 `origin/main` 更新。负责部署的那台机器更新后，还会自动把 Worker 也部署上去。
2. **所有机器都换成新版之后，才运行 `noob migrate --apply`。** 只有这一步有严格的先后要求。
3. **新界面最后才出现。** 网页和 App 来自最新的 `v*` 发布，合并和部署都不会带来新界面。

下文的 `~/.noop` 指你现有的目录，更早安装的是 `~/.agent-hub`。更新前用 `noop` 命令；更新并重启之后，`noop` 和 `noob` 都能用。

## 什么不变

| 内容 | 换版之后 |
|---|---|
| 任务、历史、决策、日志 | 原样保留。旧任务里写的角色只当作历史，没做完的由同一个 agent 接着做 |
| 待你处理的卡片、已给出的批准 | 编号和状态不变，已经回答过的卡片不会再问 |
| 自动化 | 名字、时间表、上次运行时间都不变 |
| 按角色设的运行器顺序和自主级别 | 对自动化和旧任务，迁移前继续生效，迁移时变成对应自动化的设置，级别只收紧不放宽。更新后新建的其他任务只看全局设置，见[第 0 步](#0-开始前) |
| 角色的旧记忆 `agents/<角色>/` | 留在原处，`noob recall` 仍能搜到 |
| `noop`、`hub` 命令，`NOOP_*`、`HUB_*` 变量 | 继续可用。`NOOP_*` 和 `NOOB_*` 设一个就行 |
| 数据目录和系统服务 | 沿用现有的目录和服务名，不会多装一个 |
| 已装的 App | 不用重装。换新客户端之前，设置里的成员列表是空的 |

MCP 工具有三处不同：`list_agents` 和 `reassign_task` 没有了，`create_task` 不再有 `agent` 参数，新增 `list_skills` 和 `read_skill`。

## 0. 开始前

合并之前，先确认[这个分支的 CI](#第一次发布前检查-ci) 都通过了。

然后在主控机上记下现状，换完后对照：

```sh
noop status > ~/noop-before.txt
noop tasks >> ~/noop-before.txt
cp -a ~/.noop/data ~/noop-data-before
```

这份备份只用来对照，或者取回单个文件。**不要整个拷回去**：同步会把它当成新的改动，已经做完的任务会回到队列里再做一遍。

**用角色限制过运行器的**（比如不让某个角色用 Codex），合并之前先设好全局列表。更新后新建的普通任务不再属于某个角色，只看全局列表；没有全局列表，三种运行器都可能用上，而 Codex 没有禁止规则。`lead` 的列表会当作全局列表，设过就不用再加。没有就写进 `config.toml`：

```toml
[clis.areas]
general = ["claude"]
```

旧版不认识这张表，会忽略它。更新到一半时，想让还是旧版的机器也守住这个列表，就在已有的 `[clis.agents]` 表里再加一行 `noob = ["claude"]`（没有这张表就建一张），迁移时它会一起去掉。自动化和旧任务原来的角色列表仍然优先。自主级别也一样：普通任务只看全局级别，原来某个角色更严的，要么把全局级别改严，要么接受这个变化。

**某台机器的 `~/.noop/noop.toml` 里写过 `[clis]`、`[[routine]]`、`[slack]` 或 `[discord]` 的**，合并之前移到 `config.toml`，或者那台机器的 `config.local.toml`。新版不再从 `noop.toml` 里读这几张表，只有 `[slack]` 的两个 token 可以留在那里。

**想自己决定 Worker 什么时候部署**，就在合并之前，在 `~/.noop/data/config.toml` 已有的 `[cloud]` 表里设好 `deploy_host`。表里已经有这一行的，记下原来的值再改；没有才加。同一个表或同一个键写两次，整个文件就读不出来，所有机器都会停住。

```toml
deploy_host = "nobody"   # 任何一台机器都不叫这个名字
```

等它同步到其他机器再合并。不设也可以：Worker 会在负责部署的机器更新后自动部署。这台机器是 `deploy_host` 里写的那台，没写就是主控机。

## 1. 更新所有机器

合并之后什么都不用做。每台机器默认每 30 分钟检查一次，在没有任务运行时更新：拉代码，跑完整的测试，通过后重启。重启最多每小时一次。

测试不通过就退回原来的版本，继续用旧代码：

- 测试超时，日志里会写一行 `self-update to … deferred`，6 小时后再试。
- 其他失败，日志里会写一行 `self-update to … failed its tests`，这台机器会叫 AI 自己排查，并且不再试这个提交，直到 `main` 上有新的提交，或者你在那台机器上运行 `noop update`。所以更新完要逐台核对版本。

不想等的话，二选一：

- App：设置 › 版本 › 更新所有机器。
- 趁那台机器没有任务在跑，运行 `noop update`，再运行 `noop restart --force`。只更新不重启，后台进程还是旧的。

更新到一半时，还是旧版的机器领到新任务，不看 `[clis.areas]`，只看 `[clis.agents]` 里的 `noob` 那一行（见第 0 步）。全部更新完就恢复。

想让某台机器先不动，在那台机器上运行 `noop stop`，它会等正在跑的任务结束。Linux 和 macOS 上，重新登录或开机后服务会自己再起来，要再停一次。别停主控机：自动化、对话和卡片都靠它。

**怎样算完成**：每台机器的 `noob status` 里，`version` 都是合并后的提交，并且没有写着正在运行的服务还是另一个版本。长期关着的机器也要算进去，迁移前让它更新好。

## 2. 部署 Worker

第 0 步没有动 `deploy_host`，这一步会自动完成。动过的话，等平时负责部署的那台机器更新好，在它上面运行：

```sh
noob cloud deploy
```

尽量不要换一台机器来部署。SMTP 密码通常只在原来那台的 `config.local.toml` 里；换了机器时，Worker 会保留原有的邮件设置。

成功后把 `deploy_host` 改回原来的值，原来没有就删掉这一行，否则以后的 Worker 都要手动部署。从这里开始，改 `config.toml` 用 `noob edit`：它会先检查格式，再让改动生效。直接改文件的话，正好有任务在运行就会被撤回，改过的内容放在 `~/.noop/held/`。

这次部署只新增技能用的表，不改已有数据。新旧机器和新旧 Worker 可以混用一段时间：Worker 还是旧版时，新机器用代码里自带的技能。

**怎样算完成**：主控机会在一小时内把自带的技能放进技能库，当天日志里有一行 `skills: … shipped skills added`，`noob skill list` 能列出它们。等不及就在主控机上运行 `noob restart --force`。

过了一小时还没有这一行，多半是自动部署失败了，**而且第一次不会有任何提示**：这次更新由旧版代码执行，它不报告部署失败。在负责部署的机器上运行 `noob cloud deploy`，看它报什么，最常见的是 wrangler 没有登录。以后的更新部署失败时，会在当天日志里写一行 `the Worker was not updated`，并通知你原因。

不想等到那时才发现，就在合并之前到那台机器的 `~/.noop/app/cloud` 里运行 `bunx wrangler whoami`，确认还登录着。

## 3. 迁移设置

确认第 1、2 步都完成了，再继续。先在主控机上预览，这一步不改任何东西：

```sh
noob migrate
```

预览会列出每一处改动：

- 去掉 `config.toml` 里自动化的 `agent`，以及按角色写的 `routine_agents`、`[clis.agents]`、`[autonomy.agents]`。
- 把同样的设置写到 `settings.json`，改为按自动化记录（`clis.areas`、`autonomy.areas`）。`lead` 的运行器顺序成为全局默认（`clis.areas.general`）；名下没有自动化的角色，设置不保留。
- 把 `policies/` 里的 `experiments`、`orchestration`、`review`、`verification` 移到 `memory/archive/policies/`，它们的内容由技能代替。

`!` 开头的行需要你看。另外要自己检查两处：

- **按角色设过自主级别的自动化。** 以前角色的级别只决定小事能不能不问你，现在自动化的级别还决定它能不能直接开始。所以迁移只会收紧，不会放宽：角色比全局更自由的，改用全局级别，想让它自己开始就在 App 里单独设；角色比全局更严的照搬过来，以前直接开始的，现在要等你批准。这两种都会用 `!` 列出来。
- **旧的默认提示词。** 迁移不改提示词，也不一定会提醒。例如 `evolve` 里的 "Run your evolve loop (see profile)" 指的是已经没有的角色说明。把你的 `evolve`、`evolve-deep`、`workflow-coach`、`daily-report`、`focus-check` 和 [`templates/config.toml`](../templates/config.toml) 里的同名项对照一遍，换成新写法，**名字不要改**。

没问题就执行：

```sh
noob migrate --apply
```

被替换的文件保存在 `~/.noop/migrated/<时间>/`。没做完的任务还在用的角色，设置会先留着，等这些任务结束后再运行一次即可。重复运行是安全的。

**带上你自己的技能。** 如果准备了一个文件夹，就用 `noob migrate <文件夹>` 预览，再加 `--apply` 执行。里面可以有：

- `data.patch`：对数据目录的 git diff，比如改好的提示词和笔记。要改的地方后来又变过的话，这个文件的改动整个不应用，预览里会写明。
- `skills/<名字>/SKILL.md`，或者只给一个项目用的 `skills/<项目>/<名字>/SKILL.md`。`<项目>` 是 `channels/` 里的文件名，项目要先建好，否则这个技能提交不上去。等你确认的提案最多 40 个，超出的也提交不上去，处理掉一些后再运行一次。

技能只会作为提案提交，要你在 App 里打开它（「今天」和 Skills 页都会列出来）点「发布」才生效，所以得先有新客户端（第 4 步）。例外是 Skills 页设成了「低风险自动生效」：风险低的提案会直接生效。默认是「先问我」，迁移完之前保持不变。这个文件夹是私有的，不要放进代码仓库。

## 4. 发布新客户端

1. 先看[第一次发布前检查 CI](#第一次发布前检查-ci)。
2. 在 `origin/main` 的提交上打一个比现有版本都高的 `v*` 标签。桌面 App 会自己更新，iPhone 通过 TestFlight 更新。如果事先写了草稿发布，CI 只会往里面加文件，要自己发布它：`gh release edit <标签> --draft=false -R LVtomatoJ/noob`。
3. 发布完成后，在负责部署的机器上再运行一次 `noob cloud deploy`，或者在 App 里点「更新所有机器」。Worker 上的网页是部署时从最新发布里取的，不重新部署就还是旧界面。

新图标：App 里面的标志随自动更新换掉。桌面和程序坞上的图标属于安装包本身，自动更新通常只换代码，不一定会换它。第一次发布后看一眼，没换就把 App 重新安装一次。iPhone 的图标随新的 TestFlight 版本换。

## 5. 告诉 Worker 你用的是付费套餐

Worker 默认按免费套餐的上限决定什么时候丢掉不重要的通知、什么时候缩短文件历史。账号是付费套餐的话，等所有机器都更新完，在主控机上运行 `noob edit`，在 `[cloud]` 表里加一行，再运行一次 `noob cloud deploy`：

```toml
plan = "paid"
```

不要提前加：旧版部署时会重写这张表，这一行会丢。Noob 平时的用量不变，仍按免费套餐的五分之一来设计。

## 为什么不会重复执行

- **定时任务**：上次运行时间记在主控机的 `data/logs/routine-state.json`，按自动化的名字存（每台机器各跑一遍的自动化，各记各的）。更新和迁移都不碰它。上一次还在排队或运行时，也不会再开一次。
- **任务**：一个任务只能被一台机器领走，这一点由 Worker 保证，规则没有变。
- **你发的消息**：处理到哪一条记在 `~/.noop/cloud-inbox.json`，照旧接着往下读。
- **卡片**：编号不变，已经关闭的不会再处理。
- **技能**：内容相同的提案只算一次。
- **服务**：沿用原来的服务名，每台机器仍然只有一个后台进程。

切换期间**不要**做下面四件事，它们才会造成重复：给自动化改名，更换主控机，修改 `[cloud] url`，手动再装一个服务。

## 怎么检查

| 看什么 | 应该是 |
|---|---|
| `noob status` | 每台机器都是新版本，服务在运行，Cloudflare 用量正常 |
| `noob tasks` | 和 `~/noop-before.txt` 对得上，只多出新产生的任务 |
| `noob tasks` 里的 `routines waiting for your approval`（没有就不显示） | 没有多出原本会直接开始的自动化 |
| App 里待你处理的卡片 | 一张没少，也没有重复的 |
| `noob skill list`、`noob skill log` | 技能都在，没有意外的改动 |
| 再运行一次 `noob migrate` | `Settings and policies need no change.` |
| 新完成的任务文件 | 用到技能的，有 `skills_used` 一行 |
| 当天日志里的自动化 | 每个自动化按时运行，每次只运行一遍 |
| 每台机器的 `~/.noop/held/` | 没有文件。有的话，说明有任务运行时规则被改过，已被撤回：可能是任务改的，也可能是你自己正好在那时直接改了文件（用 `noob edit` 就不会） |
| 几小时后再看 `noob status` 的用量 | 没有明显高于换版前 |

## 怎么退回

按倒序退：先退迁移，再退代码。

**退回迁移。** 在主控机上做，选没有任务运行的时候。或者先 `noob stop`，做完再 `noob start`：

```sh
cp -a ~/.noop/migrated/<时间>/. ~/.noop/data/
```

预览里显示为新增的文件要手动删掉，例如 `memory/archive/policies/` 下的四个，以及原来没有的 `settings.json`。迁移之后又改过的设置会丢。

**退回机器。** 在 `main` 上撤销合并并推送：

```sh
git revert -m 1 <合并提交>
```

各台机器会像更新一样自己换回去，也要跑完旧版的测试。只在某台机器上签出旧代码没有用，自动更新会把它拉回 `main`。

**退回 Worker。** 负责部署的机器换回旧代码时会自动部署旧的 Worker，设了 `deploy_host = "nobody"` 就要手动部署。旧 Worker 不认识技能用的表，但不受影响，表里的内容也都留着。

**退回技能。** 还没发布的提案，打开后点「不采纳」。学来的版本用 `noob skill rollback <名字> --reason "原因"` 退回，效果明显变差的会自动退回。

**退回客户端。** App 不接受比自己旧的版本，只能修好之后发一个更高的版本。

**退回单个文件。** 先从第 0 步的备份里取。Worker 也留着历史（最多 90 天，每个文件最多 30 个版本；总存储超过 500 MB（设了 `[cloud] plan = "paid"` 是 5 GB）时只留最新一版，规则、记忆、知识和设置留最近十版；日志、心跳、`memory/experience/`、`memory/lessons.md` 和 `memory/judge-feedback.md` 没有），新版 App 的「知识库」里可以看到规则、记忆和知识文件的旧版本并退回；`config.toml` 和 `settings.json` 不在那里，只能带着登录会话调用 `/api/files/history` 和 `/api/files/revert`。

## 只有你同意才会发生的事

| 动作 | 影响什么 |
|---|---|
| 合并这个分支 | 所有机器自动更新，Worker 随后自动部署（除非设了 `deploy_host = "nobody"`）。新建的普通任务改看全局的运行器列表和自主级别（第 0 步） |
| 部署 Worker | 新增技能库和它的接口 |
| `noob migrate --apply` | `config.toml`、`settings.json`、四个策略文件。不会放宽任何权限 |
| 发布你的私有技能 | 之后每个适用的任务都会用到它 |
| 打 `v*` 标签 | 所有已装的客户端更新，不能退回旧版本 |
| 修改下面的旧标识 | 见下表 |

旧版会向上游作者上报使用统计，新版去掉了。机器、Worker、App 各自换成新版后就不再上报。

## 还在用旧名字的标识

产品已经叫 Noob，下面这些仍是旧名，**不改不影响使用**。每一项都可以单独决定。

GitHub 仓库已经改名为 `LVtomatoJ/noob`。GitHub 会转发旧地址，已有的机器、App 和安装命令照常可用，但不要再用 `noop` 这个名字新建仓库，否则转发会失效。

Mac 和 iPhone 客户端已经改名为 Noob。Mac 版在打包和签名前统一使用 `Noob.app`，保留 `dev.noop.app`，登录数据的位置不变。只更新代码不会改 Finder 里的文件名。安装完整的 Mac 更新，或重新运行 `install-client.sh`，就能从原来的 `Noop.app` 升级。若同名位置已有其他应用，安装脚本会停下，请先检查那个应用。

| 标识 | 在哪里 | 改了会怎样 |
|---|---|---|
| 客户端的 bundle ID | `nsh.json` 的 `id`；`scripts/prepare-client-release.py`，打包时以它写的为准，iPhone 的也在这里 | 系统会把它当成另一个 App。每台设备都要手动重装、重新登录，更新用的证书和 TestFlight 上的 App 也要重新做 |
| Windows 和 Linux 客户端的名字 `Noop` | `nsh.json` 的 `name` 和对应的安装脚本 | 改名要兼容原来的可执行文件路径、快捷方式和更新包 |
| 更新地址 `noop.lvtomatoj.stream` | `nsh.json` 的 `updater.url`、`scripts/prepare-client-release.py`，以及 Cloudflare 上 Worker 绑定的自定义域名 | 平时打开的地址已经是 `noob.lvtomatoj.stream`，两个域名指向同一个 Worker。更新地址写死在已装的 App 里，旧域名要保留到所有设备都重装完 |
| Worker 的名字 | `config.toml` 的 `[cloud] name` | 等于新建一个空的 Worker。要用 `scripts/cloud-copy.sh` 把数据搬过去，再让所有机器和 App 换地址 |
| 系统服务的名字 | 每台机器的 systemd、launchd 或计划任务 | 要先 `noob stop`，再删掉旧的服务文件，然后运行 `noob install`：只要旧文件还在，它就沿用旧名。两个服务同时在，所有事情都会做两遍 |
| 发布文件的名字 `noop-*` | `release.yml`、`src/webclient.ts`、安装脚本、`cloud/src/index.ts` | 还没更新的机器会按旧名字下载。改名后，两种名字要同时发布一段时间 |
| `noop.toml` | 每台机器的 `~/.noop/`，存 Worker 地址和机器密钥 | 找不到这个文件，机器就连不上 Worker。要先让代码两个名字都认，再改 |
| 请求头 `x-noop-host` | `src/sync.ts`、`src/security.ts`、`src/cli.ts`、`cloud/src/index.ts` | 用户看不到，改了没有好处。要改就得让 Worker 先同时认两个名字 |

## 第一次发布前检查 CI

下面的 `gh` 命令都要带 `-R LVtomatoJ/noob`：本地仓库同时连着上游，不带的话 `gh` 会去看上游的仓库，PR 也会开到那边。

这个分支改过 `nsh.lock`。如果 CI 用的打包工具和锁文件的版本不一致，合并后的第一个 `v*` 发布就可能失败。合并前核对一遍，打标签前再看一次第 1 项：

1. **打包用的 NSH 版本。** `release.yml` 里是 `NSH_REF: ${{ vars.NSH_VERSION || 'v0.11.1' }}`。运行 `gh variable list -R LVtomatoJ/noob`，如果有 `NSH_VERSION`，以它为准。
2. **它不能低于 `nsh.json` 的 `minRuntime`**，并且要和 `nsh.lock` 里 `nsh-extra` 的版本相配。三处现在是 0.11（打包用 0.11.1）。
3. **`nsh.json` 的依赖和 `nsh.lock` 要一致。** 改了一个没改另一个，就用同一版本的 NSH 重新生成锁文件。
4. **看这个分支的 PR。** 它改了 `nsh.json`，所以会触发 `release` 工作流，只打包、不发布。各个 `package` 任务和 `ios` 都通过了再合并。`ci` 里的 `app` 任务用同一版本的 NSH 跑客户端测试，也要通过。合并后想再验一遍，运行 `gh workflow run release --ref main -R LVtomatoJ/noob`，同样只打包、不发布。

PR 检查不到 `testflight` 和 `publish`，它们只在打标签时运行。打完标签后要单独看：

- `testflight` 失败不影响桌面版发布。确认 Apple 还没收到这个构建，才能重跑；已经收到了，就打下一个版本号。
- `publish` 失败时不会有新的发布，已装的 App 保持原样。
