// The Markdown of the rendering samples (RT.U1-11): one answer for each family of things Markdown can hold.

const LONG_WORD = `https://example.com/reports/2026/december/${'a-very-long-address-without-a-space-'.repeat(6)}end`

export const MARKDOWN_BASICS = `# Release check for 2.4

The short version: **two things are left**, both small. Everything in *italics* is my guess, ~~the old plan~~ is gone, and
the flag is called \`FEED_CURSOR\`.

## What is done

- Read layer
  - Pages newest first
  - Keeps events of the same millisecond
    - Tested with 10,000 events
- Browser feed
  1. Connects
  2. Resumes after a dropped connection
  3. Shows a quiet line while it waits

## What is left

1. Migration note for 2.3
2. The announcement
   - Text by reviewer
   - Picture by designer

### Checklist

- [x] Tests are green
- [x] Reviewed
- [ ] Release notes merged
- [ ] Tag pushed

#### Where this comes from

> The feed must never skip an event, even when two arrive in the same millisecond.
>
> > Agreed. That is the one rule we test on every change.

See the [cursor notes](https://example.com/cursors) or open https://example.com/feed directly.[^1]

---

After the rule, one last line.

[^1]: Measured on the test server, not on a real one.
`

export const MARKDOWN_TABLES = `A narrow one first:

| Agent | Tasks |
|---|---:|
| lead | 3 |
| builder | 11 |

And a wide one, with a column for each check:

| Library | Licence | Downloads a week | Last release | Works offline | Retries | Priorities | Delayed jobs | Dashboard | Our note |
|:--|:-:|--:|:--|:-:|:-:|:-:|:-:|:-:|:--|
| queue-one | MIT | 1,204,331 | 2026-11-30 | yes | yes | yes | yes | no | The safe pick: small, well tested and nothing else to run beside it |
| queue-two | Apache-2.0 | 88,120 | 2026-08-02 | no | yes | no | yes | yes | Needs a server of its own |
| queue-three | ISC | 3,410 | 2024-01-15 | yes | no | no | no | no | \`npm i queue-three\` still works, but nobody looks after it |
`

export const MARKDOWN_TEXTS = `A very long address without a space must not push the page wide:

${LONG_WORD}

And the same in code: \`${'segment/'.repeat(24)}file.ts\`

Emoji: 🚀 ✅ 🧪 👩‍💻 🇳🇱 and a face with a skin tone 👍🏽.

Chinese: 发布说明已经准备好了，请在合并之前再检查一次迁移步骤。

Japanese: リリースノートの下書きができました。

Arabic, right to left:

ملاحظات الإصدار جاهزة للمراجعة، والخطوة التالية هي اختبار الترحيل.

- قائمة قصيرة
- بند ثان مع كلمة cursor في الوسط

Hebrew: הטיוטה מוכנה לבדיקה.
`

/** Raw HTML in an answer is text, never a page: nothing here may run, load or make an element. */
export const MARKDOWN_HOSTILE = `I found this in the feed, and it must stay plain words:

<script>window.sampleRan = true</script>

<b onclick="window.sampleRan = true">Press me</b>

<img src="x" onerror="window.sampleRan = true">

[A link that would run](javascript:window.sampleRan=true)

Inline too: <a href="#" onclick="window.sampleRan = true">click</a> and that was all.
`

export const markdownPicture = (path: string): string => `The chart of this week, from my folder:

![Jobs a day, drawn as bars](workspace://${path})

A picture from another website is never fetched, only named:

![The logo on the other site](https://example.com/logo.png)
`

export const MARKDOWN_MATHS = `Maths comes as it was written:

$$
\\bar{x} = \\frac{1}{n} \\sum_{i=1}^{n} x_i
$$

And inside a line: $e^{i\\pi} + 1 = 0$.

\`\`\`mermaid
flowchart LR
  person[You] --> lead
  lead --> builder
  builder --> reviewer
  reviewer -- sends back --> builder
  reviewer -- approves --> person
\`\`\`
`
