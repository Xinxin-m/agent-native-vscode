# Library Code

Library Code brings Claude Code, Codex, and your files into one workspace. Resume a conversation with its original account, see where each project stands, and open Markdown, HTML, and PDFs alongside your chats. Use the browser Workbench on macOS or Linux, or build the Code-OSS desktop app for Apple Silicon.

![Browser Workbench showing the Command Center with sample tasks and threads](docs/screenshots/workbench-command-center.png)

## Quick start

Install Git and Python 3.11 or later. The bundled browser app requires no Node.js.

```sh
git clone https://github.com/Xinxin-m/agent-native-vscode.git
cd agent-native-vscode
./install.sh
./run.sh
```

Open [Library Workbench](http://127.0.0.1:8744/workbench). The installer creates local configuration, adds transcript refresh hooks, and imports existing CLI chats without model calls. For setup without hooks, follow the [manual steps](docs/AGENT-ONBOARDING.md#first-local-launch).

**Set it up with your agent.** Open the clone in Claude Code or Codex and give your agent the following instruction.

> Read the README and agent onboarding guide. Install Library, import my existing chats without model calls, and help me connect my accounts. Preserve my settings and ask me only when sign-in needs my input. Verify that Workbench opens and reports the expected accounts.

## Connect accounts

1. Install [Claude Code](https://code.claude.com/docs/en/setup), [Codex](https://github.com/openai/codex), or both on the machine running Library.
2. Open **Accounts**, choose **Add account**, select the provider, and choose **Continue in browser**. Complete provider sign-in. Use **Open sign-in link** or **Copy link** if the browser did not open.
3. Return to **Accounts** to check the connection. To import newly accessible local transcripts, choose **Rescan** or run `python3 app/pipeline.py --parse-only`. Existing signed-in CLI profiles are discovered automatically.

![Workbench Accounts with the add-account provider and sign-in controls](docs/screenshots/account-connection.png)

Library can import local Claude Code and Codex transcripts. Provider sign-in does not import chats from the Claude or ChatGPT websites. Each profile keeps credentials in its provider’s storage. See [account setup and troubleshooting](docs/AGENT-ONBOARDING.md#connect-accounts).

## Work across projects and folders

- **Files** adds local folders and configured SSH hosts. Choose a host and enter a folder path in the browser, or use **Add Workspace** in Library Code desktop. See [remote folder setup](docs/AGENT-ONBOARDING.md#open-remote-folders).
- **Command Center** connects projects, threads, and the chats doing the work. It reconciles provider task updates with saved task and thread decisions. Use the [task workflow](docs/AGENT-ONBOARDING.md#keep-tasks-and-threads-current) to teach your agent how to keep it current.
- **Chat and document panes** let you keep several conversations and files open together. Select text in Markdown or HTML and copy with the standard shortcut. Press Enter inside a Markdown bullet or numbered item to continue the list.

## Choose your interface

| Interface | Setup |
| --- | --- |
| Browser Workbench | Follow the quick start. You can use it without the desktop app. |
| Library Code desktop | Follow [Build Library Code](desktop/docs/build-and-update.md) for the pinned Code-OSS build on Apple Silicon. Start the same local backend first. |
| Standard VS Code | Run `python3 package.py` in `app/vscode-library/`, then choose **Extensions: Install from VSIX**. |

## Privacy and permissions

Library listens on `127.0.0.1`. Imported history, preferences, and task state live in Git-ignored `app/data/`. Provider CLIs keep their original transcripts and credentials. Browser drafts and layouts are local to the browser.

Library can auto-accept eligible tool requests, and native provider settings control what a run can access. Read [execution permissions](docs/AGENT-ONBOARDING.md#execution-permissions) before sending the first prompt. Keep the server on loopback.

## Develop or adapt

The Python backend is in `app/`, the React Workbench is in `app/workbench/`, and the native app source is in `desktop/`. See [contributing](CONTRIBUTING.md) for tests and [release checks](docs/RELEASE.md) for the allowlisted packager. The [agent prompts](prompts/README.md), [roles](agents/README.md), and [optional research skills](skills/writing-guidelines/SKILL.md) can also be used in your own workspace.

MIT. The desktop retains the [Code-OSS license](desktop/upstream-LICENSE.txt) and [upstream notices](desktop/upstream-ThirdPartyNotices.txt). See [third-party licenses](THIRD-PARTY-LICENSES.txt) for the bundled browser dependencies.
