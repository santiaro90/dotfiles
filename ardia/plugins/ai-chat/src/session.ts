import { chunk, close, end, fetch } from "ardia/net";
import { closeStdin, exit, kill, output, spawn, write } from "ardia/process";
import { get, set } from "ardia/storage";
import { Lines, SYSTEM, claudePrompt, ollamaMessages, parseLine } from "./protocol.ts";
import type { Context, Message, Model } from "./protocol.ts";

const OLLAMA = "http://localhost:11434/api";
const CLAUDE: Model[] = ["sonnet", "opus", "haiku"].map((name) => ({ provider: "claude", name }));
// The UI caps a page or file at 40,000 characters, about 10k tokens
const CONTEXT_TOKENS = 16_384;

type Run = { id?: number; provider: Model["provider"]; lines: Lines; stderr: string; error?: string; early: (() => void)[] };

const errorText = (error: unknown): string => (error instanceof Error ? error.message : String(error));

let changed = (_key: string) => {};
export const onChange = (handler: typeof changed) => {
  changed = handler;
};

export let models = CLAUDE;
let lastModel = CLAUDE[0];

const abort = (provider: Model["provider"], id: number) =>
  provider === "claude" ? kill(id, "term").catch(() => {}) : close(id);

export class Session {
  key: string;
  messages: Message[] = [];
  model = lastModel;
  run: Run | null = null;

  constructor(key: string) {
    this.key = key;
  }

  update(change: Partial<Session> = {}): void {
    Object.assign(this, change);
    changed(this.key);
  }

  async ask(text: string, context?: Context): Promise<void> {
    if (!text.trim() || this.run) return;
    const run: Run = { provider: this.model.provider, lines: new Lines(), stderr: "", early: [] };
    const question: Message = { role: "user", text: text.trim() };
    // The conversation is resent every time, so don't repeat an unchanged page or file
    if (context && !this.messages.some((message) => message.context?.text === context.text)) question.context = context;
    this.messages.push(question, { role: "assistant", text: "" });
    this.update({ run });
    try {
      const id = await start(this.model, this.messages);
      if (this.run !== run) return void abort(run.provider, id);
      run.id = id;
      for (const deliver of run.early) deliver();
    } catch (error) {
      if (this.run === run) this.finish(errorText(error));
    }
  }

  hear(run: Run, data: string): void {
    for (const line of run.lines.push(data)) {
      const { text, error } = parseLine(run.provider, line);
      if (error) run.error = error;
      if (text) this.messages[this.messages.length - 1].text += text;
    }
    this.update();
  }

  finish(error?: string | null): void {
    const last = this.messages[this.messages.length - 1];
    if (last?.role === "assistant" && !last.text) this.messages.pop();
    if (error) this.messages.push({ role: "assistant", text: error, error: true });
    this.update({ run: null });
  }

  stop(): void {
    const { run } = this;
    if (!run) return;
    this.finish();
    if (run.id !== undefined) abort(run.provider, run.id);
  }

  pick(model: Model): void {
    lastModel = model;
    this.update({ model });
    set("model", model).catch((error) => console.error(error));
  }
}

const sessions = new Map<string, Session>();

export function sessionFor(key: string): Session {
  let session = sessions.get(key);
  if (!session) sessions.set(key, (session = new Session(key)));
  return session;
}

export function forget(prefix: string): void {
  for (const [key, session] of sessions) {
    if (!key.startsWith(prefix)) continue;
    session.stop();
    sessions.delete(key);
  }
}

// Events can arrive before spawn or fetch returns the id they belong to
function on(provider: Model["provider"], id: number, act: (session: Session, run: Run) => void): void {
  for (const session of sessions.values()) {
    const { run } = session;
    if (run?.provider !== provider) continue;
    const deliver = () => {
      if (session.run === run && run.id === id) act(session, run);
    };
    if (run.id === undefined) run.early.push(deliver);
    else deliver();
  }
}

output.on(({ id, stream, data }) =>
  on("claude", id, (session, run) => (stream === "stdout" ? session.hear(run, data) : (run.stderr += data))),
);
exit.on(({ id, code }) =>
  on("claude", id, (session, run) =>
    session.finish(run.error || (code === 0 ? null : run.stderr || `claude exited with code ${code}`)),
  ),
);
chunk.on(({ id, data }) => on("ollama", id, (session, run) => session.hear(run, data)));
end.on(({ id, error }) =>
  on("ollama", id, (session, run) => {
    // Ollama's error replies don't end in a newline
    session.hear(run, "\n");
    session.finish(error || run.error);
  }),
);

async function start({ provider, name }: Model, messages: Message[]): Promise<number> {
  if (provider === "claude") {
    const args = ["-p", "--model", name, "--tools", "", "--safe-mode", "--no-session-persistence", "--system-prompt", SYSTEM];
    const { id } = await spawn("claude", [...args, "--output-format", "stream-json", "--verbose", "--include-partial-messages"], {});
    await write(id, claudePrompt(messages));
    closeStdin(id);
    return id;
  }
  const { id, status, body } = await fetch(`${OLLAMA}/chat`, {
    method: "POST",
    body: JSON.stringify({ model: name, messages: ollamaMessages(messages), think: false, options: { num_ctx: CONTEXT_TOKENS } }),
    stream: true,
    timeoutMs: 600_000,
  });
  if (id === undefined) throw new Error(body || `Ollama answered ${status}`);
  return id;
}

export async function loadModels(): Promise<void> {
  try {
    const { body } = await fetch(`${OLLAMA}/tags`, { timeoutMs: 3000 });
    const local = JSON.parse(body ?? "").models.map(({ name }: { name: string }) => ({ provider: "ollama", name }));
    models = [...local, ...CLAUDE];
  } catch (error) {
    console.warn("Ollama isn't reachable:", errorText(error));
    models = CLAUDE;
  }
}

export async function loadLastModel(): Promise<void> {
  lastModel = ((await get("model")) as Model | null) ?? lastModel;
}
