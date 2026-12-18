---
title: Build courses with AI assistants
summary: Connect Claude, ChatGPT, Claude Code or Codex; what they can do; prompts that work; and staying in control.
section: AI assistants
order: 30
---

CourseForge speaks the **Model Context Protocol (MCP)**, so AI assistants can create and edit courses directly: outline a course from a PDF, write lessons, add images and questions, apply your brand kit, check the course and export it. Their edits appear live in the editor, marked **(AI)**, and you can undo them like your own.

## Connect Claude or ChatGPT

Open **AI connections** in the sidebar and copy the MCP URL.

- **Claude**: Settings → Connectors → Add custom connector → paste the URL.
- **ChatGPT**: Settings → Apps & Connectors → Advanced → Developer mode → Create → paste the URL.

You'll be asked to sign in to CourseForge and approve access. The assistant then acts **as you, with your role**: a viewer's assistant can read but not change anything.

![AI connections: the MCP URL, personal tokens and your connected apps.](/help/connections.png "AI connections")

## Connect Claude Code or Codex (terminal)

**AI connections** has a **Connect from the terminal** section with these commands, ready to copy with your server's address. In the commands below, `https://your-courseforge/mcp` stands for that address.

**Claude Code**

1. Add CourseForge for all your projects:
   `claude mcp add --transport http --scope user courseforge https://your-courseforge/mcp`
2. Start `claude`, type `/mcp`, choose **courseforge** and **Authenticate** (or run `claude mcp login courseforge`). Sign in to CourseForge in the browser and approve access.
3. `claude mcp list` shows it connected.

**Codex**

1. `codex mcp add courseforge --url https://your-courseforge/mcp`
2. `codex mcp login courseforge`, then sign in and approve in the browser (`--no-browser` prints a link to open elsewhere).
3. `codex mcp list` shows it.

**With a personal token instead** (machines without a browser, scripts): create a token under **Personal token** (it's shown once). The page then shows the exact Claude Code command and the Codex setup with your token filled in:

- Claude Code: add `--header "Authorization: Bearer YOUR_TOKEN"` to the `claude mcp add` command.
- Codex: put the token in an environment variable (`export COURSEFORGE_TOKEN=...`) and add this to `~/.codex/config.toml`:

  ```toml
  [mcp_servers.courseforge]
  url = "https://your-courseforge/mcp"
  bearer_token_env_var = "COURSEFORGE_TOKEN"
  ```

Other MCP clients connect the same way: the URL with browser sign-in (OAuth), or with an `Authorization: Bearer` header.

## Connect through your company's AI gateway

If your organisation uses an MCP gateway such as JumpCloud's AI Gateway, connect your assistant to the **gateway's URL** (for JumpCloud, `https://ai.jumpcloud.com/mcp`), not to CourseForge's. You sign in with your company account, and CourseForge appears among the gateway's servers with its tool names prefixed (for example `cf`). The assistant still acts as you, with your role. If you see *This tool isn't allowed*, ask your admin to turn your AI client on in the gateway. Admins: see [Setting up JumpCloud](/help/jumpcloud).

## What assistants can do

- **Build**: create courses and microlearning, outline them, and add, edit, move, duplicate and delete lessons and blocks, including several blocks at once. Start lessons from templates; insert, save and delete block templates; build scenarios with a cast and variables, and custom canvases.
- **Questions**: write knowledge checks, quizzes and question banks, and use or contribute to the shared question library.
- **Media**: search free images and add them with credits; bring in pictures, audio, video, captions and downloadable files from a link; add AI narration where your server has a voice; take and refresh [screenshots of your apps](/help/screen-capture) and organise the image library.
- **Design**: apply, import and create brand kits (respecting locks); set the theme, cover, navigation, format and LMS tracking; set the glossary and footnotes.
- **Check**: run the course check and fix what it finds; render lessons as pictures to judge the design.
- **Versions**: save snapshots before a big change and restore them.
- **Import and translate**: import Word, PowerPoint, PDF, Markdown, HTML and Rise files as new courses; translate courses.
- **Library**: list, create, rename and delete folders, move courses, share courses and team folders, change who can see a course, duplicate courses and restore deleted ones.
- **Review**: create and turn off review links, read comments, leave their own comments for the team, reply, and resolve threads.
- **Publish**: export to any format; create live LMS packages, share links and LMS links (LTI), publish updates and set their update options; read their results and survey answers.
- **Show you the course, playable, right in the chat** (see below).

The full list, with every input, is the [MCP tool reference](/help/mcp-reference).

## Prompts that work

- "Read this PDF and build a 5-lesson course for new managers on giving feedback. Use our brand kit, a knowledge check after each key idea, a scenario in lesson 4 and a 6-question quiz at the end. Check it and fix any issues."
- "Go through the review comments on *Safety basics*, make the changes and resolve each comment."
- "Make lesson 2 more visual: replace the long text with cards and a before/after."
- "Translate the course into Spanish as a new course." 

## Previews in the conversation

Ask the assistant to "show me the course". In apps that support interactive previews (MCP Apps), such as Claude and Claude Desktop, the course appears inside the conversation and plays exactly as learners will see it: open lessons, flip cards, answer questions. Use **Full screen** for more room, and **Open in editor** to start polishing.

Elsewhere, the assistant gives you the editor link instead, and it can render lessons as images to check and adjust the design itself.

The preview loads the course and the player from your CourseForge server, so it needs to be reachable from the internet (as it is for Claude to connect at all). Previews aren't reported to an LMS or counted anywhere.

## Staying in control

- Every change is live and undoable; co-editors see the AI's cursor.
- Owners can turn AI access off, or off for viewers, and revoke any connection in [Admin → AI access](/help/admin-settings).
- Revoke your own connections on the **AI connections** page.
- Suspending a member stops their assistants immediately.
