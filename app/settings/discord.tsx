// The Discord connection.
import { type DiscordView, patches, discordInviteUrl, toggleDiscordChannel, discordSignature } from "../hub";
import { L } from "../i18n";
import { Dropdown } from "../parts";
import { IconButton, Row } from "../ui";
import { Connection, ReplyField, Steps, UpdatePrimary, type Wrap, watchModel } from "./connection";
import type { Settings } from "./store";

/** The Discord bot token, stored as the team's shared key (src/discord.ts reads it on the primary). */
export const DISCORD_KEYS = [
  { name: "DISCORD_BOT_TOKEN", prefix: "", label: () => L("Bot token", "Bot 令牌"), hint: () => L("Bot → Reset Token, then copy it", "Bot 页 → Reset Token，然后复制") },
];
const DISCORD_STATE = (v: DiscordView | undefined, saved = false) => {
  switch (v?.state === "setup" && saved ? "connecting" : v?.state) {
    case "connected": return L("Connected", "已连接");
    case "connecting": return L("Connecting…", "连接中…");
    case "setup": return L("Waiting for the bot token", "等待填写 Bot 令牌");
    case "error": return L("Can’t connect", "连接失败");
    default: return L("Off", "未开启");
  }
};
const discordError = (code?: string) =>
  code === "token_rejected" ? L("Discord rejected the token. Reset it on the Bot page and paste it again.", "Discord 拒绝了令牌，请在 Bot 页重置后重新粘贴。")
  : code === "intents" ? L("Turn on Message Content Intent on the Bot page (step 2).", "请在 Bot 页开启 Message Content Intent（第 2 步）。")
  : code ?? "";
const DISCORD_LIMITS = [0, 10, 20, 50];
const DISCORD_PORTAL = "https://discord.com/developers/applications";

function Guilds(props: { st: Settings; view: DiscordView }) {
  const st = props.st, view = () => props.view;
  const watched = (id: string) => view().rules.guilds.find((g) => g.id === id)?.channels ?? [];
  const set = async (g: { id: string; name?: string }, c: string, on: boolean) => {
    if (!st.saving() && (await st.load())) await st.save(patches.discord({ guilds: toggleDiscordChannel(view().rules.guilds, g, c, on) }));
  };
  // When the bot loses access, the owner must still be able to remove a channel.
  const servers = () => {
    const live = view().guilds ?? [];
    return [...live, ...view().rules.guilds.filter((g) => !live.some((l) => l.id === g.id)).map((g) => ({
      id: g.id, name: g.name ?? g.id, channels: [] as { id: string; name: string; forum?: boolean }[],
    }))];
  };
  return (
    <If when={servers().length} else={<Row testID="discord-no-servers" title={L("No servers yet", "还没有服务器")} lines={0}
      sub={L("Once the bot connects, invite it in step 4.", "连上 Bot 后，在第 4 步邀请它。")} subLines={0} />}>
      <Each of={servers()} key={(g) => g.id}>
        {(g) => {
          const available = () => g().channels.filter((c) => !watched(g().id).includes(c.id));
          const channel = (id: string) => g().channels.find((c) => c.id === id);
          const name = (id: string) => `#${channel(id)?.name ?? id}`;
          return (
            <>
              <Row testID={`discord-guild-${g().id}`} icon="layers" title={g().name} w={600} lines={2}
                sub={view().guilds?.some((x) => x.id === g().id) ? undefined : L("Not connected", "未连接")}
                end={<If when={available().length}>
                  <Dropdown hideLabel testID={`discord-add-${g().id}`} label={L("Watch", "关注")} value={L("Add channel", "添加频道")}
                    options={available().map((c) => ({ id: c.id, label: name(c.id), detail: c.forum ? L("Forum", "论坛") : undefined, testID: `discord-add-${c.id}` }))}
                    selected="" onPick={(id) => void set(g(), id, true)} />
                </If>} />
              <Each of={watched(g().id)} key={(id) => id}>
                {(id) => <Row testID={`discord-channel-${id()}`} title={name(id())} lines={2} icon="chat"
                  sub={channel(id())?.forum ? L("Forum", "论坛") : undefined}
                  end={<IconButton testID={`discord-channel-remove-${id()}`} icon="close" label={L(`Stop watching ${name(id())}`, `不再关注 ${name(id())}`)}
                    disabled={!!st.saving()} onPress={() => void set(g(), id(), false)} />} />}
              </Each>
            </>
          );
        }}
      </Each>
    </If>
  );
}

export function DiscordSettings(props: { settings: Settings; Wrap: Wrap }) {
  const st = props.settings, W = props.Wrap;
  const token = DISCORD_KEYS[0];
  void st.loadSecrets();
  const saved = () => st.view()?.effective.discord?.state === "connected" || !!st.secrets()?.some((k) => k.name === token.name);
  const account = (v: DiscordView) => {
    const n = v.guilds?.length ?? 0;
    return v.state === "connected" && v.bot ? `@${v.bot} · ${L(`${n} ${n === 1 ? "server" : "servers"}`, `${n} 个服务器`)}` : "";
  };
  const next = (v: DiscordView) => v.error === "intents" ? 1 : v.error === "token_rejected" ? 2 : !saved() ? 0 : !v.guilds?.length ? 3 : -1;
  const Setup = (props: { v: DiscordView }) => (
    <W title={L("Connect your bot", "连接 Bot")} hint={L("Invite the bot only where it can view channels, read history and send messages and thread replies. The saved token stays hidden.", "Bot 只需查看频道、读取历史、发送消息和在子区回复的权限。令牌保存后不再显示。")}>
      <Steps st={st} next={next(props.v)} steps={[
        { id: "discord-step-create", title: L("Create an application", "创建应用"), hint: L("In the Developer Portal, choose New Application. Open the Bot page.", "在 Developer Portal 点 New Application，然后打开 Bot 页。"),
          url: DISCORD_PORTAL, label: L("Open Portal", "打开 Portal"), actionID: "discord-step-create-open" },
        { id: "discord-step-intent", title: L("Turn on Message Content Intent", "开启 Message Content Intent"), hint: L("On the Bot page, find Privileged Gateway Intents. Noob needs this to read questions.", "在 Bot 页找到 Privileged Gateway Intents。不开就读不到问题。"),
          url: DISCORD_PORTAL, label: L("Open Portal", "打开 Portal"), actionID: "discord-step-intent-open" },
        { id: "discord-key-DISCORD_BOT_TOKEN", title: token.label(), hint: token.hint(), key: token.name, actionID: "discord-key-set" },
        { id: "discord-step-invite", title: L("Invite the bot to a server", "邀请 Bot 加入服务器"), hint: props.v.app ? L("Choose a server, then Authorize.", "选择服务器，点 Authorize。") : L("Available once the bot connects.", "Bot 连上之后可用。"),
          url: props.v.app ? discordInviteUrl(props.v.app, props.v.permissions) : undefined, label: L("Invite", "邀请"), actionID: "discord-invite" },
      ]} />
    </W>
  );
  return (
    <If when={st.view()?.effective.discord} else={<UpdatePrimary st={st} id="discord" Wrap={W} />}>
      {(v) => <>
        <Connection id="discord" st={st} view={v()} Wrap={W} limits={DISCORD_LIMITS}
          account={account(v())} state={DISCORD_STATE(v(), saved())}
          hint={L("Noob answers technical questions once with a source. It never replies to bots. Plans, release dates, promises, business and people go in your daily digest.", "Noob 只解答技术问题，附上查过的出处，每条消息最多答一次，不回复 Bot。计划、发布时间、承诺、商务和人事留到每日汇总。")}
          detail={v().state === "error" ? discordError(v().error) : !v().rules.enabled ? L("Turn on to watch Discord.", "开启后关注 Discord。")
            : saved() ? L("The primary machine connects within a minute or two.", "主控机会在一两分钟内连接。") : L("Finish the four steps below.", "完成下方四步。")} />
        <If when={v().rules.enabled}>
        <If when={next(v()) >= 0}><Setup v={v()} /></If>
        <W title={L("Channels Noob watches", "关注的频道")} hint={L("Only messages in these channels, threads and forum posts reach Noob.", "只有这些频道、子区和论坛帖子里的消息会交给 Noob。")}>
          <Guilds st={st} view={v()} />
        </W>
        <W title={L("Message filter", "消息筛选")} hint={L("Other messages are discarded before any AI reads them.", "其他消息直接丢弃，不交给 AI 读取。")}>
          <ReplyField st={st} id="keywords" value={(v().rules.keywords ?? []).join(", ")} placeholder={v().rules.keywords ? L("Every message", "所有消息") : L("Server default", "服务器默认设置")} />
        </W>
        <W title={L("Signature", "署名")}>
          <ReplyField st={st} id="discord" value={v().rules.signature} placeholder={discordSignature(watchModel(st.view()!, "discord"))} />
        </W>
        <If when={next(v()) < 0}><Setup v={v()} /></If>
        </If>
      </>}
    </If>
  );
}
