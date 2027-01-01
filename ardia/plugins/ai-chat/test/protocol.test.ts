import assert from "node:assert/strict";
import { test } from "node:test";
import { Lines, claudePrompt, knownLinks, ollamaMessages, parseGptModels, parseGptSearch, parseImages, parseLine, parsePlan, parseSearch, parseVideos, planPrompt, typedPlan } from "../src/protocol.ts";
import type { Message, Search } from "../src/protocol.ts";

const page = { title: 'A "b"', url: "https://a.test", text: "body" };
const history: Message[] = [
  { role: "user", text: "one", context: page },
  { role: "assistant", text: "two" },
  { role: "assistant", text: "boom", error: true },
  { role: "user", text: "three" },
  { role: "assistant", text: "" },
];

test("lines survive being split across chunks", () => {
  const lines = new Lines();
  assert.deepEqual(lines.push('{"a"'), []);
  assert.deepEqual(lines.push(":1}\n{}\n{"), ['{"a":1}', "{}"]);
});

test("prompts keep the page and drop errors and the pending reply", () => {
  assert.equal(claudePrompt([{ role: "user", text: "hi" }]), "hi");
  const prompt = claudePrompt(history);
  assert.match(prompt, /<page title="A \\"b\\"" url="https:\/\/a.test">\nbody\n<\/page>\n\none/);
  assert.doesNotMatch(prompt, /boom/);
  assert.deepEqual(ollamaMessages("", history).map(({ role }) => role), ["system", "user", "assistant", "user"]);
});

test("files are tagged as files", () => {
  const prompt = claudePrompt([{ role: "user", text: "q", context: { title: "a.txt", text: "body" } }]);
  assert.equal(prompt, '<file title="a.txt">\nbody\n</file>\n\nq');
});

test("both providers' streams parse", () => {
  const delta = { type: "stream_event", event: { delta: { type: "text_delta", text: "x" } } };
  assert.equal(parseLine("claude", JSON.stringify(delta)).text, "x");
  assert.equal(parseLine("claude", '{"type":"result","is_error":true,"result":"limit"}').error, "limit");
  assert.equal(parseLine("ollama", '{"message":{"content":"y"}}').text, "y");
  assert.equal(parseLine("ollama", '{"error":"no model"}').error, "no model");
  assert.deepEqual(parseLine("claude", "not json"), {});
});

test("a local model plans without seeing the page", () => {
  const { prompt } = planPrompt("ollama", history, "today");
  assert.doesNotMatch(prompt, /body|A \\"b|a\.test|boom/);
  const stopped: Message[] = [{ role: "user", text: "old" }, { role: "user", text: "new" }];
  assert.doesNotMatch(planPrompt("ollama", stopped, "today").prompt, /old/);
  assert.match(prompt, /web page is attached[^]*three/);
  assert.match(planPrompt("claude", history, "today").prompt, /titled "A \\"b\\""/);
});

test("plans fall back to no search", () => {
  assert.deepEqual(parsePlan('```json\n{"tool":"web","query":" x "}\n```'), { tool: "web", query: "x", explain: false });
  for (const bad of ["", "no", '{"tool":"web","query":""}', '{"tool":"rm","query":"x"}']) assert.equal(parsePlan(bad).tool, "none");
  assert.deepEqual(typedPlan("/image-search red cars"), { tool: "images", query: "red cars", explain: false });
  assert.equal(typedPlan("what is /web-search for?"), null);
});

test("links come from the search output, and only real ones are known", () => {
  const links = JSON.stringify([{ title: "A", url: "https://x.test/a" }, { title: "A", url: "https://x.test/a" }, { title: "B", url: "javascript:alert(1)" }]);
  const content = `Web search results for query: "q"\n\nLinks: ${links}\n\nSome facts.\n\nREMINDER: cite`;
  const found = parseSearch(JSON.stringify({ type: "user", message: { content: [{ type: "tool_result", content }] } }));
  assert.deepEqual(found, { sources: [{ title: "A", url: "https://x.test/a" }], summary: "Some facts." });
  assert.equal(parseSearch('{"type":"user","message":{"content":[{"type":"tool_result","is_error":true,"content":"no"}]}}'), null);
  const messages: Message[] = [
    { role: "user", text: "see https://u.test", search: { ...found!, tool: "web", query: "q" } },
    { role: "assistant", text: "https://made.up" },
  ];
  assert.deepEqual(knownLinks(messages), ["https://u.test", "https://x.test/a"]);
  assert.match(claudePrompt(messages.slice(0, 1)), /<results query="q">\n- \[A\]\(https:\/\/x\.test\/a\)\n\nSome facts\.\n<\/results>\n\(.*\)\n\nsee/);
  const pictures = claudePrompt([{ role: "user", text: "see", search: { ...found!, tool: "images", query: "q" } }]);
  assert.doesNotMatch(pictures, /x\.test|Some facts/);
});

test("GPT search results parse", () => {
  const event = (type: string, results?: object[]) => JSON.stringify({ type, item: { type: "web_search", results } });
  const a = { type: "text_result", title: "A", url: "https://x.test/a", snippet: "Some facts." };
  assert.deepEqual(parseGptSearch(event("item.completed", [a, a, { ...a, url: "javascript:alert(1)" }])), {
    sources: [{ title: "A", url: "https://x.test/a" }],
    summary: "A: Some facts.\nA: Some facts.",
  });
  for (const line of ["not json", event("item.started"), event("item.completed")]) assert.equal(parseGptSearch(line), null);
});

test("image results come from Bing's page", () => {
  const cell = (data: object) => `<a class="iusc" style="" m="${JSON.stringify(data).replaceAll("&", "&amp;").replaceAll('"', "&quot;")}" href="#">`;
  const good = { t: "A \ue000cat\ue001 &amp; dog", purl: "https://a.test/p", murl: "https://a.test/i.jpg", turl: "https://ts2.mm.bing.net/th?id=1&pid=2" };
  const html = [good, good, { ...good, murl: "javascript:x" }, { t: "no links" }].map(cell).join("\n");
  assert.deepEqual(parseImages(html), [{ title: "A cat &amp; dog", url: good.purl, thumb: good.turl, image: good.murl }]);
  assert.deepEqual(parseImages("<html>blocked</html>"), []);
});

test("video results come from Bing's page", () => {
  const cell = (murl: string, title: string) =>
    `<div id="v" mmeta="${JSON.stringify({ murl, turl: "https://ts3.mm.bing.net/th?id=1&pid=15.1&W=160&H=120" }).replaceAll("&", "&amp;").replaceAll('"', "&quot;")}"><span class="mc_bc_rc items">8:59</span><div class="mc_vtvc_title b_promtxt" title="${title}">x</div><span class="mc_vtvc_meta_row_channel">Me &amp; you</span></div>`;
  const good = "https://www.youtube.com/watch?v=1";
  const html = [cell(good, "Arms &quot;101&quot;"), cell(good, "again"), cell("javascript:x", "bad")].join("");
  assert.deepEqual(parseVideos(html), [{ title: 'Arms "101"', url: good, thumb: "https://ts3.mm.bing.net/th?id=1&pid=15.1", note: "8:59 · Me & you" }]);
  assert.deepEqual(typedPlan("/video-search cats"), { tool: "videos", query: "cats", explain: false });
});

test("GPT replies, failures and models parse", () => {
  const item = (phase: string) => JSON.stringify({ type: "item.completed", item: { type: "agent_message", text: "hi", phase } });
  assert.equal(parseLine("gpt", item("final_answer")).text, "hi");
  assert.deepEqual(parseLine("gpt", item("commentary")), {});
  assert.equal(parseLine("gpt", '{"type":"turn.failed","error":{"message":"limit"}}').error, "limit");
  const models = [{ slug: "gpt-6.1-sol", display_name: "GPT-6.1-Sol", visibility: "list" }, { slug: "x", display_name: "X", visibility: "hide" }];
  assert.deepEqual(parseGptModels(JSON.stringify({ models })), [{ provider: "gpt", name: "gpt-6.1-sol", label: "GPT-6.1 Sol" }]);
});

test("a follow-up sees the videos that were shown, but their own reply doesn't", () => {
  const search: Search = { tool: "videos", query: "q", summary: "", sources: [{ title: "Easy arms", url: "https://y.test/1", note: "8:59" }] };
  const asked: Message[] = [{ role: "user", text: "find videos", search }];
  assert.doesNotMatch(claudePrompt(asked), /Easy arms/);
  const later: Message[] = [...asked, { role: "assistant", text: "Here" }, { role: "user", text: "which is easier?" }];
  assert.match(claudePrompt(later), /1\. \[Easy arms\]\(https:\/\/y\.test\/1\) \(8:59\)/);
  assert.match(ollamaMessages("", later)[1].content, /Easy arms/);
  assert.match(planPrompt("ollama", later, "today").prompt, /Easy arms/);
});
