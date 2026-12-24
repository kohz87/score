import type { Exception } from './alignment-geometry.ts'

// RT.U1-23: what the alignment checks leave out, each with its reason. Keep it short: a new page has no entry here.
export const exceptions: Exception[] = [
  {
    selector: '.react-flow, [data-canvas]',
    reason: 'a drawing: its cards stand where the graph puts them',
  },
  {
    selector: '.usage-jobs-bars, .usage-jobs-labels, .usage-day-bars, .journey__scroll, .cz-stage',
    reason: 'a chart or a picture of the app: its parts stand where the numbers put them',
  },
  {
    selector: '.bold-desk',
    reason: 'a screen of an agent: a picture',
  },
  {
    selector: '.app-picture',
    reason:
      'the page of an app as a small picture: its frame is as wide as a window and drawn smaller',
  },
  {
    selector: '.bold-add-dialog, .bold-start-dialog',
    checks: ['columns'],
    reason: 'forms with fields next to each other; in the first the picture of the agent, centred',
  },
  {
    selector: '.code-quick',
    checks: ['columns'],
    reason: 'the names of the files stand under the words in the field, not under its edge',
  },
  {
    selector: '.code-bar',
    checks: ['edges'],
    reason: 'on a phone its first part has no box of its own, so that all buttons share two lines',
  },
  {
    selector: '.bold-chat-row',
    checks: ['columns'],
    reason: 'the dot of a room stands in the middle of the place the agents’ icons fill',
  },
  {
    selector: '.bold-topic-divider',
    checks: ['lists'],
    reason: 'a heading in the middle of its line',
  },
  {
    selector: '.file-tree',
    checks: ['columns', 'lists'],
    reason: 'a tree: each folder stands one step in',
  },
  {
    selector: '.seg',
    checks: ['columns', 'lists'],
    reason: 'one choice of a few is a control, not a card',
  },
  {
    selector:
      '.bold-tb-board, .bold-agent-menu, .bold-acts, .usage-table-scroll, .journey__table-scroll',
    checks: ['edges', 'frame'],
    reason:
      'wider than a phone by design and moved with a finger: columns of tasks, links, tables, what one can do with a message',
  },
  {
    selector: '.bold-first-run-command, .bold-first-run-member, .bold-first-run-option',
    checks: ['lists'],
    reason:
      'three kinds of rows with the same 16px inside: a mark and a tick are drawn a little smaller than their own box',
  },
  {
    selector: '.kn-body',
    checks: ['rows'],
    reason: 'a note as typed and the same note as read, beside each other: two texts, not a row',
  },
  {
    selector:
      '.cm-editor, .code-diff-lines, .change-lines, .chat-code, pre, .chat-markdown, .xterm',
    reason: 'written text and code: lists, quotes and lines have indents of their own',
  },
  {
    selector: '.change-card',
    checks: ['lists'],
    reason:
      'the prototype’s .diff, part of a message: 12 px inside, and its lines reach both edges',
  },
  {
    selector: '.bold-rail',
    checks: ['gaps', 'edges'],
    reason:
      'prototype: groups with more room between them, and items 68 px wide, in which “Connectors” has 2.5 px at each side',
  },
  {
    selector: '.chat-composer-box',
    checks: ['lists'],
    reason:
      'the message box is a field, not a card of the conversation: 20 px inside, by the spacing table of RT.U1-8',
  },
]
