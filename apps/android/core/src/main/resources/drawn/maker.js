/* global window, parent, mermaid, DOMParser, XMLSerializer */
;(() => {
  'use strict'
  let said = { state: 'busy' }
  window.addEventListener('message', (event) => {
    if (event.source === parent && event.data === 'made?') parent.postMessage(said, '*')
  })
  const wrong = (error) => (said = { state: error?.code === 'LIMIT' ? 'large' : 'wrong' })
  try {
    // As the server's own frame for diagrams has it (apps/server/src/http/diagram-frame.ts): no text of a diagram changes this.
    mermaid.initialize({
      startOnLoad: false,
      securityLevel: 'strict',
      theme: 'THE-LOOK',
      linkSchemes: [],
      limits: {
        maxSourceLength: 20000,
        maxEdges: 500,
        maxNodes: 1000,
        maxDepth: 20,
        maxOutputLength: 2000000,
        maxLayoutWork: 1500000,
      },
      // The colours themselves: an older WebView doesn't know how to work them out.
      output: { cssVariables: false },
    })
    mermaid.render('drawn', 'THE-TEXT').then(({ svg }) => {
      const made = new DOMParser().parseFromString(svg, 'text/html').querySelector('svg')
      // As XML, for a picture is read more strictly than a page.
      said =
        made === null
          ? { state: 'wrong' }
          : { state: 'made', svg: new XMLSerializer().serializeToString(made) }
    }, wrong)
  } catch (error) {
    wrong(error)
  }
})()
