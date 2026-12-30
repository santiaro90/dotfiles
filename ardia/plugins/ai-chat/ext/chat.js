import { marked } from "./vendor/marked.esm.js";

const MAX_CHARS = 40_000;
const DONE = "M5 12l5 5L20 7";
const $ = (id) => document.getElementById(id);
const bridge = globalThis.ardiaPluginBridge;
const params = new URLSearchParams(location.search);
const tabId = params.has("tab") ? Number(params.get("tab")) : null;

// Each tab has one conversation, in the panel or full window, until the tab closes
const ownTab = tabId === null ? await chrome.tabs.getCurrent() : null;
const key = `tab ${tabId ?? ownTab.id}`;
let page = null; // the tab beside this panel
let context = tabId === null ? null : { page: true }; // { page: true } or { title, text } for a file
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

const comparable = (url) => {
  try {
    const { origin, pathname, search } = new URL(url);
    return origin + pathname.replace(/\/$/, "") + search;
  } catch {
    return null;
  }
};

const sanitizer = new Sanitizer();
// An image address written by a model could leak the chat to its server
for (const tag of ["img", "picture", "source", "video", "audio"]) sanitizer.removeElement(tag);

function sourceLink({ title, url }) {
  const link = document.createElement("a");
  link.href = url;
  link.target = "_blank";
  link.rel = "noreferrer";
  link.textContent = title || url;
  return link;
}

const MAX_SOURCES = 6;

function figure({ title, url, thumb, image, note }) {
  const element = document.createElement("figure");
  const shot = image ? document.createElement("button") : sourceLink({ title, url });
  if (image) shot.type = "button";
  shot.className = "shot loading";
  shot.ariaLabel = `${image ? "Enlarge image" : "Open video"}: ${title}`;
  shot.replaceChildren();
  const picture = new Image();
  picture.alt = "";
  picture.referrerPolicy = "no-referrer";
  picture.onload = () => shot.classList.remove("loading");
  picture.onerror = () => {
    shot.classList.remove("loading");
    shot.disabled = true;
    shot.textContent = "Image unavailable";
  };
  picture.src = thumb;
  shot.append(picture);
  const name = document.createElement("span");
  name.textContent = title;
  const site = sourceLink({ title: new URL(url).hostname.replace(/^www\./, ""), url });
  const caption = document.createElement("figcaption");
  caption.append(name, ...(note ? [note] : []), site);
  element.append(shot, caption);
  if (!image) return element;
  shot.onclick = () => {
    const view = $("view");
    const full = view.querySelector("img");
    // The full picture is on the source's own server, which can refuse it
    full.onerror = () => {
      full.onerror = null;
      full.src = thumb;
    };
    full.src = image.replace(/^http:/, "https:");
    const link = view.querySelector("a");
    link.href = url;
    link.textContent = `${title} · ${site.textContent}`;
    view.showModal();
  };
  return element;
}

function sourceItem(source) {
  const item = document.createElement("li");
  item.append(sourceLink(source));
  return item;
}

// A streaming reply is redrawn many times, so keep its images instead of loading them again
const grids = new Map();
function drawSources({ tool, sources }) {
  const id = JSON.stringify([tool, sources]);
  if (!grids.has(id)) {
    const images = tool !== "web";
    const element = document.createElement(images ? "div" : "ul");
    element.className = images ? "shots" : "sources";
    element.append(...(images ? sources.map(figure) : sources.slice(0, MAX_SOURCES).map(sourceItem)));
    grids.set(id, element);
  }
  return grids.get(id);
}

const ICONS = { done: DONE, fail: "M7 7l10 10M17 7L7 17", stop: "M8 8h8v8H8z" };
const STATES = { fail: "Failed", stop: "Stopped" };
const seconds = (ms) => `${(ms / 1000).toFixed(1)} s`;
const stepsText = (steps) =>
  steps
    .map(({ title, tool, ms, state, detail, sites }, index) =>
      [`${index + 1}. ${title} [${tool}]${ms === undefined ? "" : ` ${seconds(ms)}`}${STATES[state] ? ` (${STATES[state]})` : ""}`, `   ${detail}`, ...sites.map(({ url, status }) => `   ${url} - ${status}`)].join("\n"),
    )
    .join("\n");

function make(tag, className, ...children) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  element.append(...children);
  return element;
}

const folded = new Set();
function drawSteps(steps, index) {
  const total = steps.reduce((sum, { ms }) => sum + (ms ?? 0), 0);
  const running = steps.some(({ state }) => state === "run");
  const list = make("ol");
  for (const { title, tool, ms, state, detail, sites } of steps) {
    const icon = make("i", state === "run" ? "spin" : "");
    if (state !== "run") icon.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${ICONS[state]}"/></svg>`;
    const line = make("div", "line", make("b", "", title), make("code", "", tool), make("span", "time", [STATES[state], ms !== undefined && seconds(ms)].filter(Boolean).join(" · ")));
    const places = make("ul", "", ...sites.map(({ url, status }) => make("li", "", sourceLink({ url, title: url.replace(/^https?:\/\/(www\.)?/, "") }), make("span", "", status))));
    list.append(make("li", state, icon, make("div", "", line, make("p", "", detail), places)));
  }
  const details = make("details", "", make("summary", "", "Steps", make("span", "", running ? "Working" : `${steps.length} · ${seconds(total)}`)), list);
  details.open = !folded.has(index);
  details.ontoggle = () => (details.open ? folded.delete(index) : folded.add(index));
  const copy = make("button", "row", "Copy steps");
  copy.type = "button";
  copy.onclick = async () => {
    await navigator.clipboard.writeText(stepsText(steps));
    copy.textContent = "Copied";
    setTimeout(() => (copy.textContent = "Copy steps"), 1500);
  };
  const section = make("section", "steps", details, copy);
  section.ariaLabel = "Steps";
  return section;
}

function render(message, index, writing) {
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
  element.className = `bot${message.error ? " error" : ""}${message.stopped ? " stopped" : ""}`;
  if (state.debug && message.steps?.length) text.before(drawSteps(message.steps, index));
  if (!message.text) {
    text.remove();
    return element;
  }
  if (message.error) text.textContent = message.text;
  else text.setHTML(marked.parse(message.text), { sanitizer });
  const known = new Set(state.links?.map(comparable));
  for (const link of text.querySelectorAll("a")) {
    if (!known.has(comparable(link.href))) link.replaceWith(...link.childNodes);
    link.target = "_blank";
    link.rel = "noreferrer";
  }
  if (message.search && !message.error && !message.stopped) {
    const { query, sources } = message.search;
    const used = document.createElement("div");
    used.className = "context";
    used.textContent = sources.length ? `Searched the web for “${query}”` : `No web results for “${query}”`;
    text.before(used);
    // A reply that links its sources doesn't need them listed again
    const listed = message.search.tool === "web" && (writing || text.querySelector("a"));
    if (sources.length && !listed) text.after(drawSources(message.search));
  }
  element.append(copyButton(() => plainText(text)));
  return element;
}

// Redraw only messages that changed, so streaming doesn't clear a text selection elsewhere
const drawn = [];
function drawMessages(messages) {
  const list = $("messages");
  const shown = messages.filter(({ text, steps }) => text || (state.debug && steps?.length));
  shown.forEach((message, index) => {
    const { steps, ...rest } = message;
    const writing = state.busy && index === shown.length - 1;
    const signature = JSON.stringify([state.debug ? message : rest, writing]);
    if (drawn[index] === signature) return;
    const element = render(message, index, writing);
    if (list.children[index]) list.children[index].replaceWith(element);
    else list.append(element);
    drawn[index] = signature;
  });
  while (list.children.length > shown.length) list.lastChild.remove();
  drawn.length = shown.length;
}

const modelId = ({ provider, name }) => `${provider}/${name}`;

const PROVIDERS = {
  claude: { name: "Claude", where: "Anthropic · runs in the cloud" },
  gpt: { name: "GPT", where: "OpenAI · runs in the cloud", off: "Codex isn’t available. Install it and run “codex login”, then check again." },
  ollama: { name: "Ollama", where: "Runs on this computer · installed models", off: "Ollama isn’t running. Start it on this computer, then check again." },
};

// Looking at another provider's models changes nothing until one is chosen
let provider = null;
let menuDrawn = "";
function drawMenu() {
  const { models, model, debug } = state;
  const chosen = model && models.find((option) => modelId(option) === modelId(model));
  $("model-name").textContent = chosen?.label ?? model?.name ?? "";
  $("model").ariaLabel = `Model: ${$("model-name").textContent}`;
  $("debug").checked = Boolean(debug);
  $("debug-on").hidden = !debug;
  const shown = provider ?? model?.provider ?? "claude";
  // Streaming redraws often, and new buttons would drop the keyboard focus
  const signature = JSON.stringify([models, model, shown]);
  if (signature === menuDrawn) return;
  menuDrawn = signature;
  $("providers").replaceChildren(
    ...Object.entries(PROVIDERS).map(([id, { name }]) => {
      const tab = make("button", "", name);
      tab.type = "button";
      tab.role = "tab";
      tab.ariaSelected = String(id === shown);
      tab.onclick = () => {
        provider = id;
        drawMenu();
        $("providers").querySelector('[aria-selected="true"]').focus();
      };
      return tab;
    }),
  );
  const { name, where, off } = PROVIDERS[shown];
  const options = models.filter((option) => option.provider === shown);
  $("models").ariaLabel = `${name} models`;
  $("models").replaceChildren(make("p", "", options.length || !off ? where : off));
  if (!options.length && off) {
    const again = make("button", "again", "Check again");
    again.type = "button";
    again.onclick = load;
    $("models").append(again);
  }
  for (const option of options) {
    const pick = make("button", "option", make("span", "", option.label), make("small", "", option.note ?? ""));
    pick.type = "button";
    pick.ariaPressed = String(option === chosen);
    pick.onclick = () => {
      send("pick", { model: { provider: option.provider, name: option.name } });
      $("menu").hidePopover();
      $("draft").focus();
    };
    $("models").append(pick);
  }
}

function draw() {
  const log = $("log");
  const following = log.scrollHeight - log.scrollTop - log.clientHeight < 40;
  drawMessages(state.messages);
  drawMenu();
  const onPage = context?.page;
  $("greeting").hidden = state.messages.length > 0;
  $("greeting").textContent = page ? "Ask about this page" : "What can I help you with?";
  $("dots").hidden = !state.busy || Boolean(state.messages.at(-1)?.text);
  $("status").textContent = state.status ?? "";
  $("clear").hidden = !state.messages.length;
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
  let attached = context;
  if (context?.page) {
    try {
      attached = await readPage();
    } catch (error) {
      notice(`Couldn't read this page (${error.message}). Remove it to ask anyway.`);
      return;
    }
  }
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
  try {
    state = await bridge.request("state", { key });
    draw();
  } catch {
    setTimeout(load, 1000);
  }
}

async function follow() {
  page = await chrome.tabs.get(tabId);
  draw();
}

bridge.on("state", (next) => {
  if (next.key !== key) return;
  state = next;
  draw();
});

// A link opens in the tab this chat belongs to. With cmd, ctrl or shift it opens elsewhere, as usual
document.addEventListener("click", async (event) => {
  const link = event.target.closest("a[href]");
  if (!link || !/^https?:$/.test(link.protocol) || event.metaKey || event.ctrlKey || event.shiftKey) return;
  event.preventDefault();
  $("view").close();
  const id = tabId ?? ownTab.id;
  if (tabId === null) {
    // Not awaited: open() must run while the click still counts as a user gesture
    chrome.sidePanel.setOptions({ tabId: id, path: `chat.html?tab=${id}`, enabled: true });
    await chrome.sidePanel.open({ tabId: id });
  }
  chrome.tabs.update(id, { url: link.href });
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
$("clear").onclick = () => {
  grids.clear();
  folded.clear();
  send("clear");
  $("draft").focus();
};
$("menu").onbeforetoggle = ({ newState }) => {
  if (newState !== "open") return;
  provider = null;
  drawMenu();
};
$("debug").onchange = ({ target }) => send("debug", { debug: target.checked });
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

load();
if (tabId !== null) {
  chrome.tabs.onUpdated.addListener((id) => id === tabId && follow());
  chrome.runtime.onMessage.addListener(({ close }) => close === tabId && window.close());
  follow();
}
draw();
$("draft").focus();
