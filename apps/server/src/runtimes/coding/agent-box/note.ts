// What an agent is told of its box (decision 266), so that it doesn't try in vain.

export const boxNote = (packages: boolean, browsers: readonly string[] = []): string =>
  `Your shell commands run in a closed box, without asking the person. In it:
- You can change the project folder. Not there: the rest of the home folder, other projects, other programs, this computer's localhost
  and the internet. /tmp is the box's own and lasts for this turn; your file tools don't see it.
- Each command has its own network, so start a server and test it in the same command. What a command leaves running ends with it;
  for something that goes on, use run_in_background where you may.
- Files with secrets, such as env files, are there but can't be read. Git's settings and hooks, .claude, .mcp.json, .codex, CLAUDE.md
  and AGENTS.md can't be changed ("Read-only file system", "Device or resource busy"). When "git add -A" fails because of a hidden file,
  add your files by their names. git commit works; hooks that a project installs with "npm install" can't be written.
${
  packages
    ? '- Packages: run "npm install" (or pnpm, yarn, npx) in the box as usual, without dangerouslyDisableSandbox. The person is asked once, and then only the npm registry can be reached.'
    : '- Packages can’t be downloaded in it.'
}${
    browsers.length > 0
      ? `
- Browser tests run in the box, too: ${browsers.join(' and ')} can be started there, headless and with --no-sandbox, for the box is the
  sandbox. If a project looks for its browser under the home folder, name one of these to it. Don't leave the box for that. Neither
  --no-sandbox nor such a path belongs in the project's files.`
      : ''
  }
For what needs more (a push, the internet, a database or files elsewhere, a server the person wants to open), run the command with
dangerouslyDisableSandbox: true and say why in its description. Then the person is asked. Do that for this one command only, and not for
what works in the box.
Your tools that read files ask the person, too, when the file is outside the project folder.
Agents that you start yourself have the same box and don't get this text: tell them what they need of it.`
