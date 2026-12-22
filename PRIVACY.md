# Athar — Privacy Policy

_Effective 22 December 2026_

Athar is built to keep your conversations private: **it runs on your own computer, has no account, and sends nothing to the author.** There is no analytics, no tracking, no advertising and no crash reporting.

## What stays on your computer

- The chat histories you import from ChatGPT, Claude and Gemini
- Your Claude Code, Codex, Gemini CLI and Antigravity sessions, if you turn on live sync (see below)
- Your chats in Athar, and the search index built from them
- Your settings
- Your Gemini API key, if you add one — stored encrypted with your operating system's protection

All of this is stored in Athar's data folder (on Windows, `%APPDATA%\Athar`). By default, your questions are answered by an AI model running locally through Ollama, so your conversations are never sent to an AI company. If you choose a **Gemini model** with your own API key, see below: that is the only case in which your conversations leave your computer.

## What Athar sends over the internet, and why

**Athar doesn't search the web or open links.** Your questions are answered from your past conversations, by a local model or by a Gemini model you choose.

Each request below goes directly from your computer to the service named; the author never receives it.

| When | Sent to | What is sent |
|---|---|---|
| You add a Gemini API key in Settings → Cloud models | Google (generativelanguage.googleapis.com) | The key, to check it and list the models it can use |
| You chat with a Gemini model | Google (the Gemini API) | Your message, the conversation so far, the excerpts of your past conversations that Athar found relevant to it, and excerpts of a past conversation you attached with **Ask about this** |
| You choose to install Ollama | ollama.com and GitHub | A download of the official Ollama installer |
| You download an AI model | The Ollama model library, through Ollama | A download request for that model |

These services receive the information any website receives when you visit it, such as your IP address, and handle it under their own privacy policies. Apart from the Gemini rows above, Athar does not send your imported history or your chats to any of them.

**Gemini.** What you send to a Gemini model is handled by Google under the [Gemini API terms](https://ai.google.dev/gemini-api/terms) and [Google's privacy policy](https://policies.google.com/privacy). On Google's **free** plan, Google may use what you send to improve its products, and people at Google may review it — don't use a Gemini model for anything you wouldn't want Google to see.

Athar sends only the excerpts relevant to each message, never your whole history; searching your memory always happens on your computer. If a chosen model has reached its limit, another Gemini model may answer instead. To stop, choose a local model or remove the key in Settings.

**Claude Desktop and Claude Code (optional).** If you connect them in Settings → Use your memory in Claude, Claude can search your Athar memory while you chat with it. Athar itself sends nothing over the internet for this: the search runs on your computer, and Athar gives the results only to the Claude app that asked. Claude then sends the excerpts and conversations it looked up to Anthropic as part of your Claude chat, handled under [Anthropic's privacy policy](https://www.anthropic.com/legal/privacy) and your Claude plan's terms. Connecting adds an "athar" entry to Claude Desktop's settings file and changes nothing else in it. To stop, choose Disconnect in Settings (for Claude Code, run `claude mcp remove athar`).

**Live sync (optional, off by default).** If you turn it on in Settings → Live sync, Athar reads the session logs that Claude Code (`~/.claude/projects`), Codex (`~/.codex/sessions`), Gemini CLI (`~/.gemini/tmp`) or Antigravity (`~/.gemini/antigravity`) keeps on your computer and adds each session to your memory a few seconds after it changes. It only reads these files and never changes them. It keeps what you typed, the agent's replies and a one-line note per command or file edit; tool output and file contents are left out. Nothing is sent anywhere. Turn it off in the same place; what was already synced stays until you remove it in the Memory view.

## Your control

- **Delete a chat**: it is removed from the chat list and from Athar's memory.
- **Delete chosen conversations**: in the Memory view, choose **Select**, tick conversations and delete them, or open one and choose **Delete**. Imported ones are removed from Athar; importing an export that has them brings them back.
- **Remove imported history**: in the Memory view, remove a source (ChatGPT, Claude, Gemini, Claude Code, Codex, Gemini CLI or Antigravity), or choose **Clear all imported history** to delete every imported conversation from Athar. Your export files and agent session logs are never touched. Removing a synced source also turns its live sync off.
- **Synced sessions you delete** stay deleted, unless you continue that session in the agent it came from.
- **Delete everything**: uninstall Athar and delete its data folder (`%APPDATA%\Athar` on Windows).

## Children

Athar is not directed at children under 13 and does not knowingly collect any information from anyone.

## Changes

If a future version changes what Athar sends over the internet, this policy will be updated and the new version included with that release.

## Contact

Questions about privacy: mekorobert2010@gmail.com
