<div align="center">

<img src="icon.svg" width="96" alt="">

# Conn

**See all your Claude Code sessions at once, and which one needs you.**

[Install](#install) · [The radar](#the-radar) · [Alerts](#alerts) · [Settings](#settings) · [Privacy](#privacy) · [Troubleshooting](#troubleshooting)

![Conn with five sessions on the radar. One has turned yellow, and a bar asks whether to approve the command it wants to run.](docs/approval.png)

</div>

Conn is a Mac app with a radar on one side and real terminals on the other. Every Claude Code session on your Mac is a ship on the radar, labeled with what it's doing.

- **Yellow means it needs you.** Approve or deny a command without hunting for the right window.
- **Red means a test failed.** You see it when it happens, not when you get back to that tab.
- **It finds your other sessions by itself.** Anything running in another terminal, an editor or the Claude desktop app shows up too.
- **It speaks, if you let it.** Turn on sound and it calls out when a session needs you, finishes or breaks a test.
- **Conn sends nothing off your Mac.** No account, no analytics, and your Claude Code settings aren't touched.

It's inspired by [eDEX-UI](https://github.com/GitSquared/edex-ui), the sci-fi terminal. None of its code is used.

<sub>The sessions in these pictures are made up.</sub>

## Install

There is no ready-made download yet, so you build it once and then use it like any other app.

### 1. Get what it needs

- A Mac. Conn has been built and used on Apple silicon only.
- Apple's command line tools: `xcode-select --install`
- [Node.js](https://nodejs.org). Tested with version 22.
- [Rust](https://rustup.rs) 1.94 or later. If yours is older, run `rustup update`.
- [Claude Code](https://code.claude.com), installed and signed in. Tested with version 2.1.358.

### 2. Build it

```bash
git clone https://github.com/brobertsaz/conn.git
cd conn
npm install
npm run build
```

The first build takes a few minutes.

### 3. Put it in Applications

```bash
cp -R src-tauri/target/release/bundle/macos/Conn.app /Applications/
```

Open Conn from Applications or Spotlight.

### Update

Quit Conn and run `git pull` in the project folder. Then run `npm install` and `npm run build` again, and repeat step 3. Your settings are kept.

### Uninstall

Quit Conn and move it from Applications to the Trash. To remove its saved data too, trash these folders in your Library folder, if they exist:

- `~/Library/Application Support/dev.conn.terminal`
- `~/Library/WebKit/dev.conn.terminal`
- `~/Library/Caches/dev.conn.terminal`

There is nothing to undo in Claude Code.

## First launch

1. Conn opens with a terminal. Any Claude Code session active in the last 10 minutes is already on the radar.
2. Click **Launch agent**, choose a project folder, and type a task. You can leave the task empty and type it in the terminal instead.
3. Tick **Ask me before edits and commands** if you want to approve things yourself. Conn remembers your choice.
4. If Claude Code hasn't worked in that folder before, it asks in the terminal whether you trust it. Answer there.
5. The agent's ship appears and starts moving.

Sound is off until you turn it on in **Settings**.

## The radar

Each ship is one session. Click a ship to open it.

| Label | Meaning |
|---|---|
| ready | Launched, waiting for a first task |
| working | Claude is doing something |
| needs you | Waiting for an approval or an answer |
| test failed | Its latest test run failed |
| finished | Claude ended its turn |
| closed | The session has ended |

**Distance.** Ships move toward the center as they work, and dock near it when they finish. If the agent keeps a task list, distance is the share of steps left. Without one, the ship moves closer with each action, so read it as activity, not progress.

**Exhaust.** A working ship leaves a trail, which flares when it edits a file.

The radar holds 12 sessions.

## Agents and watched sessions

What you can do with a session depends on where it was started.

| | Launched from Conn | Started anywhere else |
|---|---|---|
| Shows on the radar | Yes | Yes |
| Read what's happening | In its terminal | As a conversation |
| Type to it | Yes | No, reply where you started it |
| Approve or deny from Conn | Yes | No |
| Says when it needs an approval | Yes | No |
| Says when it has a question or a plan | Yes | Yes |
| Red alert when tests fail | Yes | Yes |

![A session running outside Conn, shown as a conversation, in the navy color with the globe and gauges hidden.](docs/conversation.png)

**An agent you launch** is ordinary Claude Code in a Conn terminal, with your usual settings, sign-in and permissions.

**A watched session** is one running in another terminal, an editor or the Claude desktop app. Click its ship to read your messages and Claude's replies. The actions in between are folded into one line, which you can click to open. Closing its tab only hides it. The ship leaves the radar after 10 quiet minutes.

## Alerts

A bar appears on the radar when something needs attention. Approvals and questions come before failed tests.

**Approvals.** When an agent you launched asks permission, the bar shows the command or file, with **Approve** and **Deny**. You can also answer in its terminal. If Claude Code is set to auto mode it decides by itself and rarely asks, so tick **Ask me before edits and commands** when you launch. Commands your Claude Code settings already allow still run without asking.

**Questions and plans.** **Show me** opens the session, because these need more than a yes or no.

![The radar has turned red because a test failed in one session. The bar offers Dismiss and Show me.](docs/red-alert.png)

**Failed tests.** The radar turns red and the bar names the session. **Dismiss** silences it until that session's tests fail again. When the tests pass, the bar says so for a few seconds. The red also clears when the agent ends its turn or you give it a new task, even if the tests still fail.

Conn notices tests run through common tools, including npm, Yarn, pnpm, Bun, Jest, Vitest, Mocha, Playwright, pytest, RSpec, Rails, PHPUnit, Cargo, Go, Swift, .NET, Gradle and Maven. It reads the totals in the output as well as the exit code, because a command like `npm test; echo done` succeeds even when tests fail.

**Sound**, when turned on:

| When | You hear |
|---|---|
| A session needs you | A beep and "Commander, your input is required." |
| Tests fail | An alarm and "Red alert," with the session's name |
| Failing tests pass | A beep |
| A session finishes | A beep and "has finished," with the session's name |

## Terminals

The terminals run your own login shell, so your prompt, aliases and tools work. Click **+** for another one.

Conn asks before you close a tab, or quit, while an agent is working. It doesn't ask for plain terminals, so closing one stops whatever is running in it.

## Globe and gauges

- **Globe:** the countries your Mac has open connections to, from any app, not just Claude. It shows up to 12. The country is where the address is registered, which may not be where the server is.
- **Processor:** the total, and a bar for each core.
- **Memory:** used and installed.
- **Network:** combined upload and download, over about the last minute.

You can hide these to make the terminal taller.

## Settings

Open with **Settings** or `⌘,`. Changes apply at once and are remembered.

<p align="center"><img src="docs/settings.png" width="480" alt="The Settings window: color, what to show, sound, voice and text size."></p>

| Setting | Choices | Default |
|---|---|---|
| Color | Dark: teal, navy, graphite, forest, violet. Light: sky, mint, lilac | Teal |
| Globe | Show or hide | Shown |
| Processor, memory and network | Show or hide | Shown |
| Alerts and voice | On or off | Off |
| Voice | Any English voice on your Mac | Mac default |
| Typing clicks | On or off | Off |
| Terminal text size | 11 to 24 | 14 |

The terminal stays dark on the light colors, because programs pick text colors that need it. Red isn't offered, because it has to keep meaning that a test failed.

![Conn in the light sky color, with a dark terminal.](docs/sky.png)

**Better voices.** The voices that come with a Mac sound robotic. You can download Premium and Enhanced ones in System Settings > Accessibility > Spoken Content. They should then be at the top of the list the next time you open Conn's Settings.

If your Mac is set to reduce motion, the radar and globe hold still.

## Shortcuts

| Keys | Action |
|---|---|
| `⌘N` | Launch an agent |
| `⌘T` | New terminal |
| `⌘W` | Close tab |
| `⌘1` to `⌘9` | Switch tabs |
| `⌘,` | Settings |
| `⌘Return` | Launch, from the task box |
| `⌘Q` | Quit |

## Privacy

- Conn sends nothing over the internet and has no analytics. Claude Code still talks to Anthropic as usual.
- Your Claude Code settings are never changed.
- Watched sessions are only read, never written to.
- Countries are looked up in a table inside the app.
- Settings and the last project folder you used are saved on your Mac.

## Troubleshooting

<details>
<summary><b>"Claude Code isn't installed, or isn't on your PATH."</b></summary>

Run `which claude` in a Conn terminal. If it finds nothing, install Claude Code or add it to your PATH, then quit and reopen Conn.

</details>

<details>
<summary><b>A session isn't on the radar.</b></summary>

It may have been quiet for more than 10 minutes, or the radar may be full. Send it a message, or close an agent you've finished with.

</details>

<details>
<summary><b>The approval bar never appears.</b></summary>

The session was started outside Conn, or it's in a mode that doesn't ask, such as auto mode. Launch an agent with **Ask me before edits and commands** ticked.

</details>

<details>
<summary><b>Tests failed but nothing turned red.</b></summary>

Conn may not recognize the command that ran them. The list is `TEST` in [`ui/agents.js`](ui/agents.js).

</details>

<details>
<summary><b>No sound.</b></summary>

Turn on **Alerts and voice**, then click anywhere in the window. macOS blocks tones until you've clicked or typed once.

</details>

<details>
<summary><b>A Mac refuses to open a copy you sent it.</b></summary>

The app isn't notarized by Apple. Build it on that Mac instead.

</details>

## Limits

- Linux and Windows are untested, and the voice is Mac only.
- Intel Macs are untested.
- Deny has been tested with a live Claude Code session, but not through Conn's own buttons. Approve has only been tested automatically.
- Watching other sessions depends on a Claude Code file format that is undocumented, so an update could break it.

## Development

```bash
npm run dev
```

```bash
npm test
```

Conn is built with [Tauri](https://tauri.app): a Rust backend and plain JavaScript with no bundler.

<details>
<summary><b>Where things are</b></summary>

| Path | What's there |
|---|---|
| `ui/main.js` | Tabs, ships, alerts and the launch window |
| `ui/agents.js` | Works out what a session is doing from its events |
| `ui/draw.js` | Radar, globe and network graph |
| `ui/settings.js`, `ui/sound.js` | Settings, tones and speech |
| `src-tauri/src/pty.rs` | Terminals, and launching Claude Code |
| `src-tauri/src/hooks.rs` | Receives events and permission requests from launched agents |
| `src-tauri/src/watch.rs` | Follows sessions started elsewhere |
| `src-tauri/src/event.rs` | Trims events and reads test totals |
| `src-tauri/src/stats.rs` | Gauges and country lookup |
| `src-tauri/src/voice.rs` | Speaks through the Mac's `say` command |

</details>

**Launched agents** run as `claude --settings <file>`, which adds [hooks](https://code.claude.com/docs/en/hooks) for that session only. The hooks post to a server on `127.0.0.1` that requires a random token, made fresh each time Conn starts. A permission request is held open until you answer in Conn or in the terminal.

**Watched sessions** are followed by reading new lines from the transcripts in `~/.claude/projects` every two seconds. `CLAUDE_CONFIG_DIR` is respected if Conn can see it.

After upgrading xterm.js, the fonts or the country data, run `npm run vendor` to copy them into the app.

## Credits

MIT licensed. Includes [xterm.js](https://xtermjs.org) (MIT), [Barlow](https://github.com/jpt/barlow) and [JetBrains Mono](https://www.jetbrains.com/lp/mono/) (OFL), country ranges from [ip-location-db](https://github.com/sapics/ip-location-db) (CC0) and coordinates from the tz database (public domain). The xterm.js and font licenses are in `ui/vendor/licenses`.
