# Telegram with a real bot (RT.U5-2)

For the lead and the owner. Nothing of this was tried with the real Telegram: the tests use a made-up one. Use a new bot for this,
never one that another program reads, and a Score of its own, never the installed one.

**1. Before.** In Telegram, `/newbot` to @BotFather: a throwaway bot. The token goes only into Score's own field, in no file, shell or chat.

**2. A Score of its own**, from the built `v2` checkout. `<empty>` is a new, empty folder; port 8760 must be free.
```bash
R=<empty>; ss -ltn | grep ':8760 '
SCORE_MODE=live SCORE_PORT=8760 SCORE_HOME="$R/home" SCORE_JOURNAL_DIR="$R/journal" SCORE_VAULT="$R/vault" \
  SCORE_WORKSPACES="$R/agents" SCORE_HERMES_HOME="$R/no-hermes" SCORE_HERMES_URL=http://127.0.0.1:9 pnpm start 2>&1 | tee "$R/log"
```
Pair the browser, set a security password, add a connection with a free model and one Score agent.

**3. Connect and link.** Settings, Connections, Telegram.
- A token with one letter changed: which sentence? Then the right one: the card shows the bot's name.
- Link my Telegram. First press Start in the bot without the link: the card says to use the link. Then with it. The card shows your name and number. Before the yes, write "one": it must never reach Score.
- Say yes. Choose the chat. From a second account (the owner's choice) and from a group with the bot: no answer, and the count goes up.

**4. Back and forth.** Note how long each answer takes.
- A question; one that makes a long answer with a table and links; `@name`; `/to`, `/stop` while it works, `/status`, `/other`.
- A photo, three photos as one album, a PDF, a voice message, a sticker, a video with words under it. While a big file goes up, write `/status`: it answers at once. A forwarded message alone, then one with your own words.
- Change a message in Telegram: one line, and nothing changes in Score. Ask for a file to be made: it comes as a document.

**5. Approvals.** Let the agent run something that asks. Off: one line without contents. Switch on: the whole question; compare it word for word
with the card. Approve there; decide the next one in Score and look at the message; press the old button.
Switch off while a question stands there: its text and buttons go. Is an address in a question a link there? It shouldn't be. `sudo` gets no buttons.

**6. What we don't know.** Write down exactly what the card says and how long it takes:
- the bot's token revoked at @BotFather (`/revoke`) while Score runs; a second Score with the same token at the same time;
- a webhook set by hand; the bot blocked on the phone, and unblocked;
- an approval decided in Score more than 48 hours after it was sent (can its message still be changed?).

**7. Away.** Stop Score with Ctrl-C, write two messages, start after two minutes: both are answered. The same with more than an hour: "Still do this?".

**8. The end.** Disconnect. Then look for the token where it must not be; type it at the prompt, so that it is in no history:
```bash
read -rs T; grep -rlaF -e "$T" "$R" || echo "nowhere"; unset T
```
Delete the bot at @BotFather and the folder `<empty>`. Into the report: the times, step 6 word for word, every sentence that wasn't clear.
