import { chunk, close, end, fetch } from "ardia/net";
import { closeStdin, exit, kill, output, spawn, write } from "ardia/process";
import { get, set } from "ardia/storage";
import { Lines, SYSTEM, claudePrompt, ollamaMessages, parseGptModels, parseLine } from "./protocol.ts";
import type { Context, Message, Model, Option } from "./protocol.ts";

const OLLAMA = "http://localhost:11434/api";
const CLAUDE: Option[] = ["Fable", "Opus", "Sonnet", "Haiku"].map((name) => ({ provider: "claude", name: name.toLowerCase(), label: `Claude ${name}` }));
// The UI caps a page or file at 40,000 characters, about 10k tokens
const CONTEXT_TOKENS = 16_384;

type Provider = Model["provider"];
type Run = { cancel: () => void };
type Job = { provider: Provider; id?: number; lines: Lines; stderr: string; error?: string; early: (() => void)[]; hear: (line: string, text: string) => void; settle: (error?: string) => void };

const errorText = (error: unknown): string => (error instanceof Error ? error.message : String(error));

let changed = (_key: string) => {};
export const onChange = (handler: typeof changed) => {
  changed = handler;
};

export let models = CLAUDE;
let lastModel: Model = { provider: "claude", name: "sonnet" };

const abort = (provider: Provider, id: number) =>
  provider === "ollama" ? close(id) : kill(id, "term").catch(() => {});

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
    const run: Run = { cancel: () => {} };
    const question: Message = { role: "user", text: text.trim() };
    // The conversation is resent every time, so don't repeat an unchanged page or file
    if (context && !this.messages.some((message) => message.context?.text === context.text)) question.context = context;
    this.messages.push(question, { role: "assistant", text: "" });
    this.update({ run });
    try {
      await this.reply(run);
      if (this.run === run) this.finish();
    } catch (error) {
      if (this.run === run) this.finish(errorText(error));
    }
  }

  async reply(run: Run): Promise<void> {
    const { model, messages } = this;
    const reply = messages[messages.length - 1];
    await listen(run, model.provider, start(model, SYSTEM, messages), (_line, text) => {
      if (!text) return;
      reply.text += text;
      this.update();
    });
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
    run.cancel();
  }

  clear(): void {
    this.stop();
    this.update({ messages: [] });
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

export function forget(key: string): void {
  sessions.get(key)?.stop();
  sessions.delete(key);
}

const jobs = new Set<Job>();

function listen(run: Run, provider: Provider, starting: Promise<number>, hear: Job["hear"]): Promise<void> {
  return new Promise((resolve, reject) => {
    const settle = (error?: string) => {
      if (jobs.delete(job)) error ? reject(new Error(error)) : resolve();
    };
    const job: Job = { provider, lines: new Lines(), stderr: "", early: [], hear, settle };
    jobs.add(job);
    run.cancel = () => {
      settle();
      if (job.id !== undefined) abort(provider, job.id);
    };
    starting.then(
      (id) => {
        if (!jobs.has(job)) return void abort(provider, id);
        job.id = id;
        for (const deliver of job.early) deliver();
      },
      (error) => settle(errorText(error)),
    );
  });
}

// Events can arrive before spawn or fetch returns the id they belong to
function on(source: "process" | "net", id: number, act: (job: Job) => void): void {
  for (const job of jobs) {
    if ((job.provider === "ollama") !== (source === "net")) continue;
    const deliver = () => {
      if (jobs.has(job) && job.id === id) act(job);
    };
    if (job.id === undefined) job.early.push(deliver);
    else deliver();
  }
}

function hear(job: Job, data: string): void {
  for (const line of job.lines.push(data)) {
    const { text, error } = parseLine(job.provider, line);
    if (error) job.error = error;
    job.hear(line, text ?? "");
  }
}

output.on(({ id, stream, data }) =>
  on("process", id, (job) => (stream === "stdout" ? hear(job, data) : (job.stderr += data))),
);
exit.on(({ id, code }) =>
  on("process", id, (job) => {
    hear(job, "\n");
    job.settle(job.error || (code === 0 ? undefined : job.stderr.trim() || `${job.provider === "gpt" ? "codex" : "claude"} exited with code ${code}`));
  }),
);
chunk.on(({ id, data }) => on("net", id, (job) => hear(job, data)));
end.on(({ id, error }) =>
  on("net", id, (job) => {
    // Ollama's error replies don't end in a newline
    hear(job, "\n");
    job.settle(error || job.error);
  }),
);

const start = ({ provider, name }: Model, system: string, messages: Message[]): Promise<number> =>
  provider === "claude"
    ? startClaude(name, system, claudePrompt(messages))
    : provider === "gpt"
      ? startGpt(name, system, claudePrompt(messages))
      : startOllama(name, ollamaMessages(system, messages));

async function run(program: string, args: string[], prompt: string): Promise<number> {
  const { id } = await spawn(program, args, {});
  await write(id, prompt);
  closeStdin(id);
  return id;
}

const startClaude = (model: string, system: string, prompt: string) =>
  run("claude", ["-p", "--model", model, "--effort", "low", "--tools", "", "--safe-mode", "--no-session-persistence", "--system-prompt", system, "--output-format", "stream-json", "--verbose", "--include-partial-messages"], prompt);

// Codex is an agent: without its tool host it can't run commands or read files, whatever a page tells it
const NO_TOOLS = ["code_mode_host", "shell_tool", "unified_exec", "view_image", "apps", "browser_use", "computer_use", "multi_agent", "plugins", "image_generation", "hooks"].flatMap((name) => ["--disable", name]);

const startGpt = (model: string, system: string, prompt: string) =>
  run("codex", ["exec", "--json", "--ephemeral", "--ignore-user-config", "--ignore-rules", "--skip-git-repo-check", "-C", "/var/empty", "-s", "read-only", "--web-search", "disabled", "--no-subagents", ...NO_TOOLS, "-c", `developer_instructions=${JSON.stringify(system)}`, "-m", model, "--effort", "low", "-"], prompt);

async function startOllama(model: string, messages: { role: string; content: string }[]): Promise<number> {
  const { id, status, body } = await fetch(`${OLLAMA}/chat`, {
    method: "POST",
    body: JSON.stringify({ model, messages, think: false, options: { num_ctx: CONTEXT_TOKENS } }),
    stream: true,
    timeoutMs: 600_000,
  });
  if (id === undefined) throw new Error(body || `Ollama answered ${status}`);
  return id;
}

async function ollamaModels(): Promise<Option[]> {
  const { body } = await fetch(`${OLLAMA}/tags`, { timeoutMs: 3000 });
  return JSON.parse(body ?? "").models.map(({ name, size }: { name: string; size: number }) => ({ provider: "ollama", name, label: name, note: `${(size / 1e9).toFixed(1)} GB` }));
}

async function gptModels(): Promise<Option[]> {
  let text = "";
  const unused: Run = { cancel: () => {} };
  await listen(unused, "gpt", run("codex", ["debug", "models"], ""), (line) => (text += line));
  return parseGptModels(text);
}

let gpt: Promise<Option[]> | null = null;

// A provider with no models isn't running or isn't installed
export async function loadModels(): Promise<void> {
  const none = (error: unknown): Option[] => {
    console.warn("Models aren't available:", errorText(error));
    return [];
  };
  gpt ??= gptModels().catch((error) => {
    gpt = null;
    return none(error);
  });
  models = [...CLAUDE, ...(await gpt), ...(await ollamaModels().catch(none))];
}

export async function loadLastModel(): Promise<void> {
  lastModel = ((await get("model")) as Model | null) ?? lastModel;
}
