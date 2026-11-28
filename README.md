# Library Code

**AI-native VS Code, a place to co-work with your agent teams.**

- **Edit slides and reports beside your agents.** Make them with your agents, edit supported HTML and Markdown in the rendered view, and compare your edits with the previous revision.
- **Use one control board for your agent team.** See your ongoing projects, work with Claude Code and Codex side by side, and pass context between them.
- **Keep several workspaces open.** Work across split panes and organize chats into named tab groups.
- **Find and resume old chats.** Search Claude Code and Codex sessions across connected accounts and machines. Resume the original conversation in its provider.

[Start in your browser](#quick-start) on macOS or Linux. [Build the Code-OSS desktop](desktop/docs/build-and-update.md) on Apple Silicon for the native editor and terminal.

![Library with a Claude chat and a Codex chat open side by side](docs/screenshots/hero.png)

## Quick start

Use macOS or Linux with Git, Python 3.11+, and a browser. Install and sign in to [Claude Code](https://code.claude.com/docs/en/setup), [Codex](https://github.com/openai/codex), or both when you want to run agents. The bundled browser interface runs without Node.js.

```sh
git clone https://github.com/Xinxin-m/agent-native-vscode.git
cd agent-native-vscode
./install.sh --no-refresh
python3 app/pipeline.py --parse-only
./run.sh
```

Open [Library Workbench](http://127.0.0.1:8744/workbench). The import reads local CLI transcripts with zero model calls. The installer creates private configuration, adds refresh hooks, and installs a Claude Code helper skill. For a first look without installing hooks or a skill, use the [manual setup](docs/AGENT-ONBOARDING.md#first-local-launch).

To install with an agent, clone the repository, open it in Claude Code or Codex, and say:

> Read README.md and docs/AGENT-ONBOARDING.md. Set up Library, import my chats without model calls, and help me connect my accounts. Install any optional skills I name from the Skills section.

Use `./install.sh --help` for optional login-service setup and uninstall. Private history stays under `app/data/`. If port 8744 is taken, set `port` in `app/data/config.json` and open `/workbench` on that port.

## Features

- **Project organization.** Library groups sessions by working folder with zero model calls. Rename, merge, pin and archive projects, or opt in to labels based on chat topics.
- **Linked handoffs.** Review the context before sending it from Claude Code to Codex or back. The receiving provider starts a new session linked to the original.
- **Live sessions.** See which agents are running on your machine and on remote hosts you connect over SSH, their status and last message, and stop the ones you no longer need.
- **Workspace files.** Open a Files tab for each workspace. Create, move and copy files across workspaces, including between your computer and a connected cluster.
- **Document review.** Edit supported HTML and Markdown in place and compare with the previous observed revision. The optional [writing and slide skills](#skills) give your agent starting points for research reports and decks.
- **Run controls.** Continue a conversation through the native CLI, answer the agent's questions and approve its tools. While the agent is working, queue a message for the end of its turn or steer it with a message it reads at its next step. A steer appears in the conversation where it was sent, and the live reply continues below it. Runs are hosted by a small process of their own (`app/provider_host.py`), so restarting the server, for example with `python3 app/scripts/restart_server.py`, does not interrupt them: the new server reattaches to each running agent.
- **Prompt navigation.** While you scroll a long chat, your current prompt stays pinned at the top. The agent tree has a second tab, My prompts, that lists every prompt in the chat and jumps to it.
- **Subagent tree.** See a chat’s recorded subagents and open their available conversations.
- **One status mark per chat.** Every chat row, tab and agent-tree node shows at most one mark, decided once on the server (`sidebar.resolve`, sent as `status_mark`): failed (red dot) > waiting for you (blue dot) > running (turning circle) > finished and not yet seen (green dot) > none. The latest event wins: a failed run clears running and waiting, and the failure stands until the conversation moves on (a later turn or a newer run).
- **Accounts.** Connect several Claude and Codex accounts and see each account's usage and reset times. Sign-in and usage-limit notices collect in one notification center, where you can move new chats to another account.

| Library and search | Projects |
| --- | --- |
| ![Search across all messages](docs/screenshots/library-search.png) | ![Projects directory](docs/screenshots/projects.png) |
| **Live sessions** | **Queue and steer** |
| ![Running sessions on this Mac and on a remote host, with stop controls](docs/screenshots/sessions.png) | ![A running chat with two queued messages and the Steer button](docs/screenshots/steer-and-queue.png) |
| **Files from two workspaces** | **A chat beside a Markdown file in split view** |
| ![A chat beside two Files tabs, with a file dragged from one workspace onto a folder in the other](docs/screenshots/files.png) | ![Markdown source and preview beside a chat](docs/screenshots/rendered-editing.png) |
| **Diff against Git** | **Subagent tree** |
| ![Markdown file compared with Git HEAD](docs/screenshots/rendered-diff.png) | ![Subagents started by one chat, nested under it](docs/screenshots/subagent-tree.png) |
| **Settings** | **Accounts and usage** |
| ![Settings page with search and sections](docs/screenshots/settings.png) | ![Claude and Codex accounts with usage bars](docs/screenshots/accounts.png) |

## Workspace controls

| Shortcut on macOS | Windows and Linux | Action |
| --- | --- | --- |
| Command-B | Ctrl+B | Show or hide the primary sidebar with chats and files. |
| Command-L | Ctrl+L | Show or hide the Notifications sidebar. In a browser that reserves this shortcut for its address bar, use the secondary sidebar button. |
| Command-F | Ctrl+F | Find text in the current chat. |
| Command-T | | Toggle the Library Code terminal. |
| Command-Option-L | | Open the Library sidebar in Library Code. |
| Command-Option-G | Ctrl+Alt+G | Group chats by project. Add Shift to group chats and files. |
| Command-Shift-E | Ctrl+Shift+E | Open a Files tab in browser Workbench. |
| Command-Backslash | Ctrl+Backslash | Open a new Workbench chat to the right. |

- **Group conversations.** Right-click a chat tab to create a named group or add the chat to an existing group. Choosing a group in another pane moves the chat there. Right-click the group name to rename it or choose a color. Click the group name to collapse or expand its tabs. In the browser, use **Tab Groups** beside the pane’s **+** button or in **Recent chats** to revisit a group. Choose **Arrange automatically** in the pane menu to group open tabs by agent or project.
- **Reveal navigation on hover.** In Settings → Appearance, set **Activity icon bar** to **Auto-hide**. Move the pointer to the left edge to reveal the icons. The open sidebar keeps its place.
- **Choose where utility pages open.** In Settings → Appearance → Panes and tabs, choose **In a pop-up** for an overlay over the current window, **New window** for a separate window, or **Inside a pane** for a tab in your workspace. The overlay is the default.
- **Open a file beside a conversation.** The default file action reuses a pane on the right or left. With one pane, it splits to the right. Under **When I click a file**, choose **New Tab in This Pane** to keep files in the current pane. HTML previews run chart scripts in an isolated frame. For a report that loads a plotting library from the web, enable **Allow web assets** in its preview.
- **Copy or open a file explicitly.** **Copy Path** gives you the plain filesystem path. Websites use **Copy Link**. Choose **Open in Default Browser** when you want a separate browser view.
- **Renew an open file.** Open previews pick up changes from disk, including edits made by a chat. Choose **Renew** to check immediately. Following a file link again brings its open tab forward in the same window. For editable HTML and Markdown, Library keeps the current contents and one previous observed version. In the browser, open the file’s **···** menu and choose **Rewind to previous version**. In Library Code, open **Diff** to compare and rewind.
- **Play local audio.** Library Code uses FFmpeg when the desktop player needs to decode a format it cannot play directly.

## Choose your interface

| | Library Code desktop | Browser workspace |
| --- | --- | --- |
| What you open | A dedicated Code-OSS application | Your browser at `http://127.0.0.1:8744/workbench` |
| Distinctive tools | VS Code-style commands, workspace file tree, file editors and terminal, with Library chats in the same window | Chat with Claude Code and Codex across workspaces and accounts, search history, and view PDFs and other files alongside chats |
| Source | `desktop/` | `app/workbench/` |
| Requirements | Built macOS Apple Silicon app, local Python backend, provider CLIs | Python backend, browser, provider CLIs; Node only to rebuild the client |

You can use either interface independently. The desktop needs the backend service, but no browser window needs to stay open. The browser needs no desktop installation. Both use the same backend and conversation history; their window layouts and drafts are client state.

### Native desktop and VS Code

Start the backend with the [quick start](#quick-start), then follow [Build Library Code](desktop/docs/build-and-update.md) to build and install the macOS Apple Silicon app from the pinned Code-OSS source. GitHub distributes the desktop as source. Keep the backend running at `http://127.0.0.1:8744`, or set `library.endpoint` to your configured loopback endpoint.

For VS Code 1.85+, build the optional extension with `cd app/vscode-library && python3 package.py`, then run **Extensions: Install from VSIX** on the file it prints. It uses the same backend.

## Connect Claude and Codex accounts

Open **Accounts** to see the native profiles Library discovered on this computer. For another account, choose **Add account**, select Claude or Codex, then **Continue in browser** and complete the provider’s sign-in. To import conversations already stored on this machine, run `python3 app/pipeline.py --parse-only` from the checkout. This reads local transcripts across configured profiles. Signing in alone does not download web chat history.

If you want several subscriptions to share requests, set up the optional pool for each provider and authorize each account there.

| Provider | Pool setup |
| --- | --- |
| Claude Code | Install CCS, add each Claude account with its OAuth flow, and enable the Claude pool. [CCS on GitHub](https://github.com/kaitranntt/ccs) |
| Codex | Start codex-lb locally, open its dashboard, and add each ChatGPT account or workspace through its sign-in flow. [codex-lb on GitHub](https://github.com/Soju06/codex-lb) |

Fresh installations use your connected accounts directly. After configuring the pools for the providers you use, set `auto_switch.pools` to `true` in your local `app/data/config.json`. Pool routing then applies to both providers.

## Skills

| Skill | What your agent can do with it |
| --- | --- |
| [chat-dashboard](app/skill/SKILL.md) | Set up Library, import chats without model calls, and troubleshoot the local index. The installer adds it to Claude Code. Codex can read the bundled file directly. |
| [Writing guidelines](skills/writing-guidelines/SKILL.md) | Turn analysis into a findings-first report with traceable numbers, units, figures, and caveats. |
| [Research paper writing](skills/research-paper-writing/SKILL.md) | Draft a paper section around a claim and its evidence, from the introduction through the exhibits. |
| [Q&A note](skills/qa-note/SKILL.md) | Turn questions about results into a readable note, with the answer up front and definitions and methods within reach. |
| [Style review](skills/style-review/SKILL.md) | Review a report, paper, or deck for clarity and fidelity before sharing it. |
| [Slide making](https://github.com/Xinxin-m/slide-making-skill) | Build and check HTML/Reveal.js or Beamer decks. Install separately using that repository's instructions. |

The four research skills are optional. Copy the full `skills/<name>/` folder, including its references, into `~/.claude/skills/` for Claude Code or `~/.agents/skills/` for Codex. Install **Writing guidelines** and **Style review** alongside the paper and Q&A skills so their cross-references resolve. An agent can do this from the checkout and preserve any skill you already have installed.

The [workspace prompts](prompts/README.md) and [agent roles](agents/README.md) are also reusable. They cover how to delegate work, verify results, preserve edits, and turn feedback into rules.

## What is in the repository

```
desktop/        regular Library Code source, pinned Code-OSS patch and build instructions
app/            server, agent broker, transcript indexer and account adapters (Python)
app/workbench/  browser workspace source (React, Dockview, Monaco)
app/web/        built browser workspace, served by the Python server
app/vscode-library/  Library Chat extension for VS Code
app/project-map/     read-only project graph
prompts/        general operating rules for agents in a long-lived workspace
agents/         agent roles: what each one does and when to use it
skills/         optional research writing and review skills
docs/           onboarding, release checks and screenshots
scripts/        release packager with an allowlist and privacy scan
AGENTS.md       instructions for an agent working on this repository
```

## How it evolves with you

`AGENTS.md` at the root is the file Codex loads in this repository, and `CLAUDE.md` imports it for Claude Code. `scripts/harness/` holds the harness scripts (session metrics, scoreboard, sweep and hooks) that the prompts rely on. It tells the agent to read `prompts/` before it changes anything. When you ask for a change to the layout, the colors or the way projects are grouped, the agent follows those rules, edits the code and keeps the change. You can edit the rules and roles as well, and install them for your other work. See [prompts/README.md](prompts/README.md) and [agents/README.md](agents/README.md).

## Privacy

Library listens on `127.0.0.1`. Your indexed history lives in the Git-ignored `app/data/` directory. The provider CLIs keep their original transcripts, and each client stores its own layout and drafts.

Account checks and agent runs contact the providers you connect. Optional model labeling sends chat text through the CLI you configure. Remote hosts and external account pools use the connections you set up. Opening a website or enabling **Allow web assets** in an HTML preview also makes network requests.

## Contributing

Contributions to the layout, the visuals, and the agent rules and roles are welcome. Use synthetic data in tests and screenshots, and never commit transcripts or `app/data/`. Read [CONTRIBUTING.md](CONTRIBUTING.md) before you open a pull request.

## Current limits

Changing a conversation’s provider, host or working folder creates a linked handoff; it does not rewrite the original native session. Remote file browsing is supported. Files move between this computer and an enrolled cluster one direction at a time; other remote writes and remote attachments are not supported. Use **Group Chats by Project** in the desktop command palette to organize open conversations by their assigned project.

## License and credits

MIT, see [LICENSE](LICENSE). The desktop derives from Microsoft Code-OSS; its upstream license and third-party notices are preserved in `desktop/`. The workspace uses the Monaco editor from VS Code (MIT, Microsoft), Dockview, React, markdown-it, KaTeX, DOMPurify, Lucide and PDF.js, each under its own license; release archives list them in `THIRD-PARTY-LICENSES.txt`. Claude Code and Codex are products of Anthropic and OpenAI; Library runs their CLIs and is not affiliated with either company.
