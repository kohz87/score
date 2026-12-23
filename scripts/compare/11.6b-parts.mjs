export const replayParts = [
  {
    name: 'Page',
    selectors: { prototype: '.page', app: '.bold-screen' },
    props: ['padding', 'gap', 'color'],
  },
  {
    name: 'Steps list',
    selectors: { prototype: '.page ol', app: '.bold-screen-steps' },
    props: ['display', 'flexDirection', 'gap', 'maxWidth', 'padding'],
  },
  {
    name: 'Step',
    selectors: { prototype: '.page .step', app: '.bold-screen-step' },
    props: ['minHeight', 'padding', 'gap', 'borderRadius', 'fontSize', 'color', 'backgroundColor'],
  },
  {
    name: 'Stage',
    selectors: { prototype: '.page .term', app: '.bold-screen-stage' },
    props: ['minHeight', 'borderRadius', 'padding', 'fontFamily', 'fontSize', 'backgroundColor'],
  },
  {
    name: 'Badge',
    selectors: { prototype: '.page .badge', app: '.bold-screen-badge' },
    props: ['padding', 'borderRadius', 'fontSize', 'fontWeight', 'color', 'backgroundColor'],
  },
]
