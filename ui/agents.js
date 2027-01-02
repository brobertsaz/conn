// What an agent is doing, worked out from Claude Code events. No DOM here, so it can be tested.
// States: idle (docked), work, ask (needs an answer), fail (tests failing), ended.

const TEST = /\b(rspec|jest|vitest|pytest|phpunit|mocha|ava|playwright|minitest|ctest)\b|\b(npm|yarn|pnpm|bun|cargo|go|deno|swift|dotnet|mix|make|rails|rake|gradlew?|mvn|flutter|dart)\b( run)? (-\S+ )*test\b|\bnode --test\b/;
// The command has to run tests, not just mention them: drop quoted text, then check each part.
export const isTest = cmd => (cmd || '').replace(/'[^']*'|"[^"]*"/g, '').split(/&&|\|\||[;|\n]/)
  .some(p => !/^\s*(git|grep|rg|cat|ls|echo|which|find|sed)\b/.test(p) && !/\binstall\b/.test(p) && TEST.test(p));

export const newAgent = (id, name) => ({id, name, state: 'idle', asks: [], uses: {}, tasks: 0, done: 0, plan: null, moves: 0, fails: false, turns: 0});

export const status = a => ({idle: a.turns ? 'finished' : 'ready', work: 'working', ask: 'needs you', fail: 'test failed', ended: 'closed'})[a.state];

const base = p => (p || '').split('/').pop();
export function describe(tool, i = {}) {
  const file = base(i.file_path);
  if (tool === 'Bash') return ['run', i.description || (i.command || '').split('\n')[0]];
  if (tool === 'Read') return ['dim', 'Read ' + file];
  if (i.file_path && ('added' in i)) return ['edit', `Edit ${file} +${i.added} -${i.removed}`];
  return ['dim', [tool.replace(/^mcp__.+?__/, '').replace(/_/g, ' '), i.pattern || i.query || i.url || i.description || i.subject || file].filter(Boolean).join(': ')];
}

// How much of the trip is left, 1 at the rim and 0 at the centre.
// With a plan it is the share of steps left. Without one, it closes in with each action but never arrives.
export function left(a) {
  if (a.state === 'idle' || a.state === 'ended') return 0;
  const [done, all] = a.plan || [a.done, a.tasks];
  return all ? Math.max(.08, 1 - done / all) : .25 + .75 * Math.exp(-a.moves / 25);
}

const settle = a => { a.state = a.asks.length ? 'ask' : a.fails ? 'fail' : 'work'; };
const same = (x, y) => JSON.stringify(x) === JSON.stringify(y);

// Applies one event. Returns what should be shown or sounded: log lines, and a cue name.
export function apply(a, e) {
  const out = {log: [], cue: null, burn: false}, before = a.state;
  let {tool, input} = e;
  if (e.use) { // transcripts name the tool only when it starts
    if (e.kind === 'PreToolUse') a.uses[e.use] = {tool, input};
    else { ({tool, input} = a.uses[e.use] || {}); delete a.uses[e.use]; if (!tool) return out; }
  }
  switch (e.kind) {
    case 'UserPromptSubmit':
      if (a.state === 'idle') Object.assign(a, {tasks: 0, done: 0, plan: null, moves: 0});
      a.asks = []; a.fails = false; a.turns++; a.state = 'work';
      if (e.prompt) out.log.push(['me', e.prompt]);
      break;
    case 'Asked': out.log.push(['me', e.prompt]); break; // typed mid-turn, so nothing restarts
    case 'Said': if (e.text?.trim()) out.log.push(['say', e.text.trim()]); break;
    case 'PreToolUse':
      a.moves++;
      if (input?.plan) a.plan = input.plan;
      if (tool === 'AskUserQuestion' || tool === 'ExitPlanMode') a.asks = [{tool, input}];
      settle(a); out.log.push(describe(tool, input));
      break;
    case 'PermissionRequest':
      if (e.request) a.asks.push({request: e.request, tool, input});
      else if (!a.asks.length) a.asks.push({tool, input});
      settle(a);
      break;
    case 'PostToolUse': case 'PostToolUseFailure': {
      const bad = e.kind === 'PostToolUseFailure';
      a.asks = a.asks.filter(q => !(q.tool === tool && same(q.input, input)));
      if (!bad && tool === 'TaskCreate') a.tasks++;
      if (!bad && tool === 'TaskUpdate' && input?.status === 'completed') a.done++;
      if (!bad && input && 'added' in input) out.burn = true;
      if (tool === 'Bash' && e.ran !== false && isTest(input?.command)) {
        // The totals in the output win over an exit code the command may have hidden.
        a.fails = bad || !!e.failed;
        if (a.fails) out.log.push(['bad', 'Tests failed']);
        else if (before === 'fail') out.log.push(['good', 'Tests passing']);
      }
      settle(a);
      break;
    }
    case 'Interrupt': case 'Stop': case 'StopFailure':
      if (a.state === 'idle') break; // one reply can be logged as several lines
      a.asks = []; a.fails = false; a.uses = {}; a.state = 'idle';
      if (e.kind !== 'Stop') out.log.push(['bad', e.kind === 'Interrupt' ? 'Interrupted' : 'Stopped by an error']);
      break;
    case 'SessionEnd': case 'exit':
      a.asks = []; a.fails = false; a.state = 'ended';
  }
  if (a.state !== before) out.cue = {ask: 'ask', fail: 'fail', idle: 'dock', work: before === 'fail' ? 'clear' : null}[a.state] || null;
  return out;
}

// Applies events that arrived together. Only where they end up is sounded: a failure already over
// by the time it is seen would sound the alarm with nothing red on the screen.
export function applyAll(a, events) {
  const out = {log: [], cue: null, burn: false}, before = a.state;
  for (const e of events) {
    const one = apply(a, e);
    out.log.push(...one.log); out.burn ||= one.burn; out.cue = one.cue || out.cue;
  }
  const ends = {ask: 'ask', fail: 'fail', dock: 'idle', clear: 'work'}[out.cue];
  if (ends !== a.state || (out.cue === 'clear' && before !== 'fail')) out.cue = null;
  return out;
}

export function answered(a, request) {
  const n = a.asks.length;
  a.asks = a.asks.filter(q => q.request !== request);
  if (n !== a.asks.length && a.state === 'ask') settle(a);
}
