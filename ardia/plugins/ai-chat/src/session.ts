import { chunk, close, end, fetch } from "ardia/net";
import { closeStdin, exit, kill, output, spawn, write } from "ardia/process";
import { get, set } from "ardia/storage";
import { Lines, PLAN_FORMAT, SYSTEM, claudePrompt, ollamaMessages, parseGptModels, parseGptSearch, parseImages, parseLine, parsePlan, parseSearch, parseVideos, planPrompt, typedPlan } from "./protocol.ts";
import type { Context, Found, Message, Model, Option, Plan, Search, Source, Step } from "./protocol.ts";

const OLLAMA = "http://localhost:11434/api";
const CLAUDE: Option[] = ["Fable", "Opus", "Sonnet", "Haiku"].map((name) => ({ provider: "claude", name: name.toLowerCase(), label: `Claude ${name}` }));
// The UI caps a page or file at 40,000 characters, about 10k tokens
const CONTEXT_TOKENS = 16_384;

const BROWSER = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36";
// Images or videos under a reply
const SHOWN = 8;
const NAMES = { web: "Web", images: "Image", videos: "Video" };
const SEARCH = "You are a search tool. Search the web once for exactly the text you are given.";

type Provider = Model["provider"];
// A reply takes up to three steps in turn: plan, search, answer
type Run = { status: string; cancel: () => void; end: () => void };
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
  debug = false;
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
    const run: Run = { status: "Writing a reply", cancel: () => {}, end: () => {} };
    const question: Message = { role: "user", text: text.trim() };
    // The conversation is resent every time, so don't repeat an unchanged page or file
    if (context && !this.messages.some((message) => message.context?.text === context.text)) question.context = context;
    this.messages.push(question, { role: "assistant", text: "", steps: [] });
    this.update({ run });
    try {
      await this.reply(run, question);
      if (this.run === run) this.finish();
    } catch (error) {
      if (this.run === run) this.finish(errorText(error));
    }
  }

  // Run one step of a reply and record what it did
  async step<T>(run: Run, [doing, done, tool]: [string, string, string], work: Promise<T>, describe: (result: T) => Partial<Step>): Promise<T> {
    const step: Step = { title: doing, tool, state: "run", detail: "", sites: [] };
    const start = Date.now();
    this.messages[this.messages.length - 1].steps!.push(step);
    this.update();
    const end = (change: Partial<Step>) => {
      if (step.state !== "run") return;
      Object.assign(step, { ms: Date.now() - start }, change);
      this.update();
    };
    run.end = () => end({ state: "stop", detail: "You stopped it here" });
    try {
      const result = await work;
      end({ title: done, state: "done", ...describe(result) });
      return result;
    } catch (error) {
      end({ state: "fail", detail: errorText(error) });
      throw error;
    }
  }

  async reply(run: Run, question: Message): Promise<void> {
    const { model, messages } = this;
    const reply = messages[messages.length - 1];
    const { context } = question;
    if (context) {
      const sites = context.url ? [{ url: context.url, status: "Read" }] : [];
      reply.steps!.push({ title: context.url ? "Read the current page" : "Read the file", tool: context.url ? "read_page" : "read_file", state: "done", detail: `“${context.title}” · ${context.text.length} characters`, sites });
    }
    const planner = plannerFor(model);
    const { tool, query, explain } =
      typedPlan(question.text) ??
      (await this.step(run, ["Choosing a tool", "Chose a tool", planner.name], plan(run, planner, messages), ({ tool, query }) => ({
        detail: tool === "none" ? "No search needed" : `${NAMES[tool]} search for “${query}”`,
      })));
    if (this.run !== run) return;
    if (tool !== "none") {
      run.status = `Searching the web for ${tool === "web" ? "" : `${tool} of `}“${query}”`;
      const searcher = searcherFor(model);
      const { sources: found, summary } = await this.step(
        run,
        tool === "web" ? ["Searching the web", "Searched the web", `${searcher.provider}_web_search`] : [`Searching for ${tool}`, `Searched for ${tool}`, `bing_${tool}`],
        tool === "web" ? searchWeb(run, searcher, query) : searchBing(tool, query),
        ({ sources }) => ({ detail: `“${query}” · ${sources.length} results`, sites: sources.map(({ url }) => ({ url, status: "Found" })) }),
      );
      if (this.run !== run) return;
      const sources = tool === "web" ? found : pickShown(found, messages, tool === "videos" && messages.some(({ role, text }) => role === "user" && /youtube/i.test(text)));
      question.search = { tool, query, sources, summary };
      if (tool !== "web" && !explain) {
        reply.text = sources.length ? "Here’s what I found:" : `Bing found no ${tool} for this. Try other words.`;
        return;
      }
    }
    run.status = "Writing a reply";
    const answer = listen(run, model.provider, start(model, SYSTEM, messages), (_line, text) => {
      if (!text) return;
      reply.text += text;
      this.update();
    });
    await this.step(run, ["Writing the answer", "Wrote the answer", model.name], answer, () => ({ detail: `${reply.text.length} characters` }));
  }

  finish(error?: string, stopped = false): void {
    const last = this.messages[this.messages.length - 1];
    const notice = error || !last.text
      ? stopped
        ? { text: "You stopped this reply.", stopped }
        : { text: error || "The model sent an empty reply. Ask again.", error: true }
      : null;
    if (notice && last.text) this.messages.push({ role: "assistant", ...notice });
    else if (notice) Object.assign(last, notice);
    this.update({ run: null });
  }

  stop(): void {
    const { run } = this;
    if (!run) return;
    run.end();
    this.finish(undefined, true);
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

// The hosted providers plan with their small, fast model
function plannerFor(model: Model): Model {
  if (model.provider === "claude") return { provider: "claude", name: "haiku" };
  return (model.provider === "gpt" && models.find(({ name }) => name.endsWith("-luna"))) || model;
}

async function plan(run: Run, model: Model, messages: Message[]): Promise<Plan> {
  const { system, prompt } = planPrompt(model.provider, messages, new Date().toDateString());
  let reply = "";
  await listen(run, model.provider, start(model, system, [{ role: "user", text: prompt }], PLAN_FORMAT), (_line, text) => (reply += text));
  return parsePlan(reply);
}

// Local models can't search, so GPT does it for them
const searcherFor = (model: Model): Model =>
  plannerFor(model.provider === "ollama" ? (models.find(({ provider }) => provider === "gpt") ?? { provider: "gpt", name: "" }) : model);

// The searcher only sees the query
async function searchWeb(run: Run, { provider, name }: Model, query: string): Promise<Found> {
  if (!name) throw new Error("Searching the web with a local model needs Codex. Install it and run “codex login”, then ask again.");
  const claude = provider === "claude";
  let found: Found | null = null;
  await listen(run, provider, claude ? startClaude(name, SEARCH, query, "WebSearch") : startGpt(name, SEARCH, query, true), (line) => {
    found ??= (claude ? parseSearch : parseGptSearch)(line);
    if (found) run.cancel();
  }).catch((error) => {
    throw new Error(`The web search failed: ${errorText(error)}`);
  });
  if (!found) throw new Error("The web search didn't return anything. Ask again to retry.");
  return found;
}

// shortcut: reads Bing's results pages, which can change or block us; use Brave's search API if they do
async function searchBing(tool: "images" | "videos", query: string): Promise<Found> {
  const { status, body } = await fetch(`https://www.bing.com/${tool}/search?q=${encodeURIComponent(query)}`, {
    headers: { "User-Agent": BROWSER },
    timeoutMs: 15_000,
  }).catch((error) => {
    throw new Error(`The search for ${tool} failed: ${errorText(error)}`);
  });
  if (status !== 200) throw new Error(`The search for ${tool} failed: Bing answered ${status}`);
  const sources = (tool === "images" ? parseImages : parseVideos)(body ?? "");
  return { sources: sources.slice(0, 24), summary: "" };
}

// Prefer YouTube when asked for, as Bing mixes in other sites, and skip what this chat already showed
function pickShown(found: Source[], messages: Message[], youtube: boolean): Source[] {
  const seen = new Set(messages.flatMap(({ search }) => search?.sources ?? []).map(({ url }) => url));
  const fitting = found.filter(({ url }) => !youtube || /^https?:\/\/(www\.)?youtu/.test(url));
  const fresh = (fitting.length ? fitting : found).filter(({ url }) => !seen.has(url));
  return (fresh.length ? fresh : found).slice(0, SHOWN);
}

const start = ({ provider, name }: Model, system: string, messages: Message[], format?: object): Promise<number> =>
  provider === "claude"
    ? startClaude(name, system, claudePrompt(messages))
    : provider === "gpt"
      ? startGpt(name, system, claudePrompt(messages))
      : startOllama(name, ollamaMessages(system, messages), format);

async function run(program: string, args: string[], prompt: string): Promise<number> {
  const { id } = await spawn(program, args, {});
  await write(id, prompt);
  closeStdin(id);
  return id;
}

const startClaude = (model: string, system: string, prompt: string, tools = "") =>
  run("claude", ["-p", "--model", model, "--effort", "low", "--tools", tools, "--allowedTools", tools, "--safe-mode", "--no-session-persistence", "--system-prompt", system, "--output-format", "stream-json", "--verbose", "--include-partial-messages"], prompt);

// Codex is an agent: without its tool host it can't run commands or read files, whatever a page tells it.
// Web search needs the host, so a search run keeps it, with the other tools still off
const NO_HOST = ["--disable", "code_mode_host"];
const NO_TOOLS = ["shell_tool", "unified_exec", "view_image", "apps", "browser_use", "computer_use", "multi_agent", "plugins", "image_generation", "hooks"].flatMap((name) => ["--disable", name]);

const startGpt = (model: string, system: string, prompt: string, search = false) =>
  run("codex", ["exec", "--json", "--ephemeral", "--ignore-user-config", "--ignore-rules", "--skip-git-repo-check", "-C", "/var/empty", "-s", "read-only", "--web-search", search ? "live" : "disabled", "--no-subagents", ...(search ? [] : NO_HOST), ...NO_TOOLS, "-c", `developer_instructions=${JSON.stringify(system)}`, "-m", model, "--effort", "low", "-"], prompt);

async function startOllama(model: string, messages: { role: string; content: string }[], format?: object): Promise<number> {
  const { id, status, body } = await fetch(`${OLLAMA}/chat`, {
    method: "POST",
    body: JSON.stringify({ model, messages, format, think: false, options: { num_ctx: CONTEXT_TOKENS, ...(format && { temperature: 0 }) } }),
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
  const unused: Run = { status: "", cancel: () => {}, end: () => {} };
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
