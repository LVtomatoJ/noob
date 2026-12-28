// `codex exec` reads its prompt and hears nothing after that. `codex app-server` runs the same turn and takes more words during it. What it reports is
// turned into the events `codex exec --json` prints, so that everything behind this reads one format.
import { type Input, type Steering, followUps, lineWriter } from "./steer";

export type ServerLaunch = { cmd: string[]; model?: string; dirs: string[] };
/** The server's command line for one of `codex exec`; none where an argument has no counterpart there, or the command is the owner's own. */
export function serverLaunch(cmd: string[]): ServerLaunch | undefined {
  if (cmd[0] !== "codex" || cmd[1] !== "exec") return;
  const out: ServerLaunch = { cmd: ["codex", "app-server"], dirs: [] };
  for (let i = 2; i < cmd.length; i++) {
    const arg = cmd[i];
    if (["--skip-git-repo-check", "--json", "-"].includes(arg)) continue;
    const value = cmd[++i];
    if (value === undefined) return;
    if (arg === "-c") out.cmd.push(arg, value);
    else if (arg === "-m") out.model = value;
    else if (arg === "--add-dir") out.dirs.push(value);
    // not as `sandbox` of `thread/start`: that writes every folder it is given into the owner's config.toml as trusted
    else if (arg === "--sandbox" && value === "workspace-write") out.cmd.push("-c", `sandbox_mode="${value}"`);
    else return;
  }
  return out;
}

/** A server that has no turn running by then is given up, and `codex exec` does the work. */
const START_MS = 60_000;
const KIND: Record<string, string> = { agentMessage: "agent_message", commandExecution: "command_execution", fileChange: "file_change", mcpToolCall: "mcp_tool_call", dynamicToolCall: "tool_call", collabAgentToolCall: "collab_tool_call", webSearch: "web_search", reasoning: "reasoning" };
function item(i: any) {
  const base = { id: i.id, type: KIND[i.type] };
  switch (i.type) {
    case "agentMessage": return { ...base, text: i.text };
    case "commandExecution": return { ...base, command: i.command, aggregated_output: i.aggregatedOutput ?? "", exit_code: i.exitCode, status: i.status };
    case "fileChange": return { ...base, changes: (i.changes ?? []).map((c: any) => ({ path: c.path, kind: c.kind?.type })), status: i.status };
    case "webSearch": return { ...base, query: i.query };
    case "reasoning": return { ...base, text: (i.summary ?? []).join("\n") };
    default: return { ...base, server: i.server, tool: i.tool, arguments: i.arguments, status: i.status };
  }
}

/** One turn on the server, with the owner's messages steered into it. `translate`: the exec event for what the server said, if there is one.
 * `over`: it was told to end here. Without that its end comes from outside, which it also reports with exit code 0. */
export function codexInput(stdin: import("bun").FileSink, prompt: string, launch: ServerLaunch, run: Steering): Input & { translate(m: any): any; readonly began: boolean; readonly over: boolean } {
  let heard: string | undefined, stop = () => {}, thread = "", began = false, over = false, calls = 0;
  const answers = new Map<number, (r: any) => void>(), sent = new Map<string, string>(), taken: string[] = [], replied = new Set<string>();
  const out = lineWriter(stdin, () => { clearTimeout(slow); stop(); });
  const end = () => { over = true; out.close(); };
  const slow = setTimeout(end, START_MS);
  const write = (m: object) => out.write(JSON.stringify(m) + "\n");
  const call = (method: string, params: object, then: (result: any) => void) => { answers.set(++calls, (r) => (r.error ? !began && end() : then(r.result))); write({ id: calls, method, params }); };
  const words = (text: string) => [{ type: "text", text, text_elements: [] }];
  call("initialize", { clientInfo: { name: "noob", title: null, version: "1" }, capabilities: null }, () => {
    write({ method: "initialized" });
    call("thread/start", launch.model ? { model: launch.model } : {}, (r) => {
      thread = r.thread.id;
      const box = r.sandbox;
      call("turn/start", { threadId: thread, input: words(prompt), ...(box?.type === "workspaceWrite" ? { sandboxPolicy: { ...box, writableRoots: [...new Set([...(box.writableRoots ?? []), ...launch.dirs])] } } : {}) }, ({ turn }) => {
        began = true;
        clearTimeout(slow);
        // refused when the turn is over: the message stays on the task for the next run
        stop = followUps(run, (text, m) => { sent.set(m.id, m.quote); call("turn/steer", { threadId: thread, expectedTurnId: turn.id, clientUserMessageId: m.id, input: words(text) }, () => {}); });
      });
    });
  });
  return {
    close: out.close,
    get heard() { return heard; },
    get began() { return began; },
    get over() { return over; },
    event: () => undefined,
    translate(m) {
      if (m.id !== undefined && !m.method) { answers.get(m.id)?.(m); answers.delete(m.id); return; }
      // Nobody is there to ask: a tool's own question is called off, anything else is told so.
      if (m.id !== undefined) return void write(m.method === "mcpServer/elicitation/request" ? { id: m.id, result: { action: "cancel", content: null, _meta: null } } : { id: m.id, error: { code: -32601, message: "nobody can answer this in an unattended run" } });
      const p = m.params ?? {};
      if (m.method === "account/rateLimits/updated") return { type: "rate_limits", rateLimits: p.rateLimits ?? p };
      if (p.threadId !== thread) return; // a helper's own conversation
      switch (m.method) {
        case "error": return p.willRetry ? undefined : { type: "error", message: p.error?.message };
        case "turn/started": return { type: "turn.started" };
        case "turn/plan/updated": return { type: "item.updated", item: { id: "plan", type: "todo_list", items: p.plan.map((s: any) => ({ text: s.step, status: s.status === "inProgress" ? "in_progress" : s.status })) } };
        case "item/started": return KIND[p.item?.type] && { type: "item.started", item: item(p.item) };
        case "item/completed": {
          if (p.item?.type === "userMessage" && sent.has(p.item.clientId)) { heard = p.item.clientId; taken.push(p.item.clientId); }
          if (p.item?.type === "agentMessage" && p.item.text?.trim()) for (const id of taken) replied.add(id);
          return KIND[p.item?.type] && { type: "item.completed", item: item(p.item) };
        }
        case "turn/completed":
          end(); // the server ends with its input
          if (p.turn?.status !== "completed") return { type: "turn.failed", error: { message: p.turn?.error?.message ?? `turn ${p.turn?.status}` } };
          for (const id of replied) run.answered.add(sent.get(id)!);
          return { type: "turn.completed" };
      }
    },
  };
}
