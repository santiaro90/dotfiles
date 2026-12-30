import { marked } from "./vendor/marked.esm.js";

const MAX_CHARS = 40_000;
const DONE = "M5 12l5 5L20 7";
const $ = (id) => document.getElementById(id);
const bridge = globalThis.ardiaPluginBridge;
const params = new URLSearchParams(location.search);
const tabId = params.has("tab") ? Number(params.get("tab")) : null;

let key = `chat ${params.get("chat")}`;
let page = null; // the tab beside this panel
let context = null; // { page: true } or { title, text } for a file
let state = { messages: [], models: [], busy: false };

const send = (topic, payload) => bridge.send(topic, { key, ...payload });

function plainText(rendered) {
  // innerText leaves list markers out, and only sees elements that are laid out
  const copy = rendered.cloneNode(true);
  copy.style.cssText = "position: fixed; left: -9999px; width: 720px";
  for (const item of copy.querySelectorAll("li")) {
    const { parentElement: list } = item;
    const marker = list.tagName === "OL" ? `${list.start + [...list.children].indexOf(item)}. ` : "- ";
    let depth = 0;
    for (let up = list.parentElement.closest("li"); up; up = up.parentElement.closest("li")) depth++;
    const first = item.firstElementChild?.tagName === "P" ? item.firstElementChild : item;
    first.prepend("\u00a0\u00a0".repeat(depth) + marker);
  }
  document.body.append(copy);
  const text = copy.innerText.replaceAll("\u00a0", " ").trim();
  copy.remove();
  return text;
}

function copyButton(getText) {
  const button = $("copy").content.firstElementChild.cloneNode(true);
  button.onclick = async () => {
    await navigator.clipboard.writeText(getText());
    const icon = button.querySelector("path");
    const before = icon.getAttribute("d");
    if (before === DONE) return;
    icon.setAttribute("d", DONE);
    button.ariaLabel = button.title = "Copied";
    setTimeout(() => {
      icon.setAttribute("d", before);
      button.ariaLabel = button.title = "Copy message";
    }, 1500);
  };
  return button;
}

function render(message) {
  const element = document.createElement("div");
  const text = document.createElement("div");
  text.className = "text";
  element.append(text);
  if (message.role === "user") {
    element.className = "me";
    text.textContent = message.text;
    if (message.context) {
      const note = document.createElement("div");
      note.className = "context";
      note.textContent = `With: ${message.context}`;
      element.append(note);
    }
    element.append(copyButton(() => message.text));
    return element;
  }
  element.className = message.error ? "bot error" : "bot";
  if (message.error) text.textContent = message.text;
  else text.setHTML(marked.parse(message.text));
  for (const link of text.querySelectorAll("a")) {
    link.target = "_blank";
    link.rel = "noreferrer";
  }
  element.append(copyButton(() => plainText(text)));
  return element;
}

// Redraw only messages that changed, so streaming doesn't clear a text selection elsewhere
const drawn = [];
function drawMessages(messages) {
  const list = $("messages");
  const shown = messages.filter(({ text }) => text);
  shown.forEach((message, index) => {
    const signature = JSON.stringify(message);
    if (drawn[index] === signature) return;
    const element = render(message);
    if (list.children[index]) list.children[index].replaceWith(element);
    else list.append(element);
    drawn[index] = signature;
  });
  while (list.children.length > shown.length) list.lastChild.remove();
  drawn.length = shown.length;
}

const modelId = ({ provider, name }) => `${provider}/${name}`;

function drawModels({ models, model }) {
  const select = $("model");
  const signature = JSON.stringify(models);
  if (select.dataset.models !== signature) {
    select.dataset.models = signature;
    select.replaceChildren(
      ...["ollama", "claude"].map((provider) => {
        const group = document.createElement("optgroup");
        group.label = provider === "claude" ? "Claude" : "Ollama";
        for (const option of models.filter((each) => each.provider === provider)) {
          const name = provider === "claude" ? `Claude ${option.name[0].toUpperCase()}${option.name.slice(1)}` : option.name;
          group.append(new Option(name, modelId(option)));
        }
        return group;
      }),
    );
  }
  if (model) select.value = modelId(model);
}

function draw() {
  const log = $("log");
  const following = log.scrollHeight - log.scrollTop - log.clientHeight < 40;
  drawMessages(state.messages);
  drawModels(state);
  const onPage = context?.page;
  $("greeting").hidden = state.messages.length > 0;
  $("greeting").textContent = page ? "Ask about this page" : "What can I help you with?";
  $("dots").hidden = !state.busy || Boolean(state.messages.at(-1)?.text);
  $("chip").hidden = !context;
  $("chip-name").textContent = onPage ? `Current page: ${page?.title ?? ""}` : context?.title ?? "";
  $("add-page").hidden = !page || Boolean(onPage);
  $("draft").placeholder = onPage ? "Ask about this page…" : "Message the assistant…";
  $("stop").hidden = !state.busy;
  $("send").hidden = state.busy;
  $("send").disabled = !$("draft").value.trim();
  if (following) log.scrollTop = log.scrollHeight;
}

async function readPage() {
  const [{ result }] = await chrome.scripting.executeScript({
    target: { tabId },
    func: (max) => ({ title: document.title, url: location.href, text: document.body.innerText.slice(0, max) }),
    args: [MAX_CHARS],
  });
  return result;
}

async function ask() {
  const text = $("draft").value.trim();
  if (!text || state.busy) return;
  const to = key;
  let attached = context;
  if (context?.page) {
    try {
      attached = await readPage();
    } catch (error) {
      notice(`Couldn't read this page (${error.message}). Remove it to ask anyway.`);
      return;
    }
  }
  if (key !== to) return;
  $("draft").value = "";
  $("log").scrollTop = $("log").scrollHeight;
  send("ask", { text, context: attached ?? undefined });
}

function notice(text) {
  const note = document.querySelector(".note");
  const before = note.dataset.text ?? (note.dataset.text = note.textContent);
  note.textContent = text;
  clearTimeout(notice.timer);
  notice.timer = setTimeout(() => (note.textContent = before), 6000);
}

async function load() {
  const wanted = key;
  try {
    const next = await bridge.request("state", { key });
    if (key === wanted) state = next;
    draw();
  } catch {
    setTimeout(load, 1000);
  }
}

// Each address in a tab has its own conversation
async function follow() {
  page = await chrome.tabs.get(tabId);
  const next = `tab ${tabId} ${(page.url ?? "").split("#")[0]}`;
  if (next !== key) {
    key = next;
    context = { page: true };
    state = { ...state, messages: [], busy: false };
    await load();
  }
  draw();
}

bridge.on("state", (next) => {
  if (next.key !== key) return;
  state = next;
  draw();
});

$("box").onsubmit = (event) => {
  event.preventDefault();
  ask();
};
$("draft").oninput = draw;
$("draft").onkeydown = (event) => {
  if (event.key !== "Enter" || event.shiftKey || event.isComposing) return;
  event.preventDefault();
  ask();
};
$("stop").onclick = () => send("stop");
$("model").onchange = ({ target }) => send("pick", { model: state.models.find((model) => modelId(model) === target.value) });
$("add-page").onclick = () => {
  context = { page: true };
  draw();
};
$("drop").onclick = () => {
  context = null;
  draw();
};
$("file").onchange = async ({ target }) => {
  const [file] = target.files;
  target.value = "";
  if (!file) return;
  // Reading a little past the limit is enough: UTF-8 uses at most 4 bytes a character
  const text = await file.slice(0, MAX_CHARS * 4).text();
  if (text.includes("\0")) return notice("Only text files can be attached.");
  context = { title: file.name, text: text.slice(0, MAX_CHARS) };
  draw();
};

if (tabId === null) load();
else {
  chrome.tabs.onUpdated.addListener((id) => id === tabId && follow());
  follow();
}
draw();
$("draft").focus();
