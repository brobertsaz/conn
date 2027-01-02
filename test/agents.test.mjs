import test from 'node:test';
import assert from 'node:assert/strict';
import {newAgent, apply, applyAll, answered, isTest, left, describe, status} from '../ui/agents.js';

const run = (...events) => { const a = newAgent(1, 'x'); let last; for (const e of events) last = apply(a, e); return [a, last]; };
const go = {kind: 'UserPromptSubmit', prompt: 'hi'};
const bash = command => ({tool: 'Bash', input: {command}});

test('a turn goes out and docks', () => {
  const [a, out] = run(go, {kind: 'PreToolUse', ...bash('ls')}, {kind: 'Stop'});
  assert.equal(a.state, 'idle'); assert.equal(out.cue, 'dock'); assert.equal(left(a), 0);
});
test('says what it is doing in plain words', () => {
  assert.equal(status(newAgent(1, 'x')), 'ready');
  assert.equal(status(run(go)[0]), 'working');
  assert.equal(status(run(go, {kind: 'PostToolUseFailure', ...bash('npm test')})[0]), 'test failed');
  assert.equal(status(run(go, {kind: 'Stop'})[0]), 'finished');
});
test('the log carries both sides of the conversation', () => {
  const [a, out] = run(go, {kind: 'PostToolUseFailure', ...bash('npm test')}, {kind: 'Asked', prompt: 'why?'});
  assert.deepEqual(out.log, [['me', 'why?']]); assert.equal(a.state, 'fail');
  assert.deepEqual(apply(a, {kind: 'Said', text: 'because'}).log, [['say', 'because']]);
});
test('failing tests raise the alert and passing tests clear it', () => {
  const [a, out] = run(go, {kind: 'PostToolUseFailure', ...bash('npm test')});
  assert.equal(a.state, 'fail'); assert.equal(out.cue, 'fail');
  assert.equal(apply(a, {kind: 'PostToolUse', ...bash('ls')}).cue, null); assert.equal(a.state, 'fail');
  assert.equal(apply(a, {kind: 'PostToolUse', ...bash('npm test')}).cue, 'clear'); assert.equal(a.state, 'work');
});
test('a failure hidden by the exit code still raises the alert', () => {
  assert.equal(run(go, {kind: 'PostToolUse', failed: true, ...bash('npm test; echo "exit=$?"')})[0].state, 'fail');
  assert.equal(run(go, {kind: 'PostToolUse', failed: true, ...bash('cat old.log')})[0].state, 'work');
});
test('a test run that was refused permission is not a failure', () => {
  assert.equal(run(go, {kind: 'PostToolUseFailure', ran: false, ...bash('npm test')})[0].state, 'work');
});
test('events that arrive together sound only where they end up', () => {
  const fail = {kind: 'PostToolUseFailure', ...bash('npm test')}, pass = {kind: 'PostToolUse', ...bash('npm test')};
  const cue = (...events) => applyAll(newAgent(1, 'x'), events).cue;
  assert.equal(cue(go, fail), 'fail'); assert.equal(cue(go, fail, {kind: 'Stop'}), 'dock');
  assert.equal(cue(go, fail, pass), null); assert.equal(applyAll(run(go, fail)[0], [pass]).cue, 'clear');
});
test('an ordinary failed command is not an alert', () => {
  assert.equal(run(go, {kind: 'PostToolUseFailure', ...bash('grep test x')})[0].state, 'work');
});
test('two requests are both kept, and another tool finishing does not dismiss them', () => {
  const [a] = run(go, {kind: 'PermissionRequest', request: 1, ...bash('a')}, {kind: 'PermissionRequest', request: 2, ...bash('b')}, {kind: 'PostToolUse', ...bash('c')});
  assert.equal(a.asks.length, 2);
  answered(a, 1); assert.equal(a.state, 'ask'); answered(a, 2); assert.equal(a.state, 'work');
});
test('a question asks for the terminal, then clears when answered', () => {
  const q = {tool: 'AskUserQuestion', input: {}};
  const [a] = run(go, {kind: 'PreToolUse', ...q}, {kind: 'PermissionRequest', ...q});
  assert.equal(a.asks.length, 1); assert.equal(a.asks[0].request, undefined);
  apply(a, {kind: 'PostToolUse', ...q}); assert.equal(a.state, 'work');
});
test('transcript results find their tool by id', () => {
  const [a] = run(go, {kind: 'PreToolUse', use: 'u', ...bash('cargo test')}, {kind: 'PostToolUseFailure', use: 'u'});
  assert.equal(a.state, 'fail'); apply(a, {kind: 'PostToolUse', use: 'unknown'}); assert.equal(a.state, 'fail');
});
test('distance follows the plan when there is one', () => {
  const [a] = run(go, {kind: 'PreToolUse', tool: 'TodoWrite', input: {plan: [3, 4]}});
  assert.equal(left(a), .25);
});
test('knows a test run from a mention of one', () => {
  for (const c of ['npm test', 'npm run test -- a', 'cd x && bundle exec rspec spec/a', 'cargo test --lib', 'python -m pytest', 'node --test', 'go test ./...']) assert.ok(isTest(c), c);
  for (const c of ['git commit -m "fix npm test"', 'grep -r pytest .', 'npm install jest', 'cat test/a.js', 'ls', '', undefined]) assert.ok(!isTest(c), c);
});
test('describes edits without their contents', () => {
  assert.deepEqual(describe('Edit', {file_path: '/a/b.ts', added: 2, removed: 1}), ['edit', 'Edit b.ts +2 -1']);
});
