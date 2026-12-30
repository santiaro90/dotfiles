import { broadcast, list as extensions, message, reply } from "ardia/extensions";
import { fired, register, unregister } from "ardia/shortcuts";
import { active, activeChanged, open, updated } from "ardia/tabs";
import { knownLinks } from "./protocol.ts";
import { forget, loadLastModel, loadModels, models, onChange, sessionFor } from "./session.ts";

const OPEN = "ai-chat.open";
const BROADCAST_MS = 60;

const report = (error: unknown) => console.error("AI Chat:", error);

function stateOf(key: string) {
  const { messages, model, run, debug } = sessionFor(key);
  return {
    key,
    model,
    models,
    debug,
    busy: run !== null,
    status: run?.status,
    links: knownLinks(messages),
    messages: messages.map(({ role, text, error, stopped, steps, context }, index) => {
      const { tool, query, sources } = (role === "assistant" && messages[index - 1]?.search) || {};
      return { role, text, error, stopped, steps, context: context?.title, search: tool && { tool, query, sources } };
    }),
  };
}

// Replies stream in many small pieces, and each broadcast carries the whole conversation
const due = new Set<string>();
onChange((key) => {
  if (!due.size) {
    setTimeout(() => {
      for (const waiting of due) broadcast("state", stateOf(waiting));
      due.clear();
    }, BROADCAST_MS);
  }
  due.add(key);
});

const ready = loadLastModel().catch(report);

message.on(async ({ client, topic, payload, requestId }) => {
  const { key, text, context, model, debug } = payload as any;
  if (topic === "forget") return forget(key);
  await ready;
  const session = sessionFor(key);
  if (topic === "ask") session.ask(text, context);
  if (topic === "stop") session.stop();
  if (topic === "debug") session.update({ debug });
  if (topic === "clear") session.clear();
  if (topic === "pick") session.pick(model);
  if (topic === "state" && requestId !== null) {
    await loadModels();
    reply(client, requestId, stateOf(key));
  }
});

async function openTab(): Promise<void> {
  const [extension] = extensions().extensions;
  if (!extension) throw new Error("the chat extension isn't installed");
  await open(`chrome-extension://${extension.id}/chat.html?chat=${Date.now().toString(36)}`);
}

// On web pages cmd+e belongs to the extension, which opens the side panel. Ardia ignores
// extension shortcuts on blank tabs, so the plugin holds the key everywhere else.
let held = false;
let queue = Promise.resolve();
const sync = () => {
  queue = queue
    .then(async () => {
      const wanted = !/^https?:/.test(active()?.url ?? "");
      if (wanted === held) return;
      await (wanted ? register(OPEN, "cmd-e") : unregister(OPEN));
      held = wanted;
    })
    .catch(report);
};
activeChanged.on(sync);
updated.on(sync);
sync();

fired.on(({ command }) => {
  if (command === OPEN && active()?.url.startsWith("chrome-extension:")) return;
  openTab().catch(report);
});
