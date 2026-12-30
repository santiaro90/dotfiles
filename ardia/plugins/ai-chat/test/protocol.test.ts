import assert from "node:assert/strict";
import { test } from "node:test";
import { Lines, claudePrompt, ollamaMessages, parseLine } from "../src/protocol.ts";
import type { Message } from "../src/protocol.ts";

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
  assert.deepEqual(ollamaMessages(history).map(({ role }) => role), ["system", "user", "assistant", "user"]);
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
