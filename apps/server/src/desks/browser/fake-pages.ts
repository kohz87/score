// The pages of the made-up browser: what a page is there, and five of them for the tests and fake mode.

export type FakeEffect =
  /** Goes there as a link, a form or a script does; `window` in a new one. */
  { go: string; window?: true } | { say: string } | { change: (page: FakePage) => void }

export interface MadeUpNode {
  role: string
  name?: string
  value?: string
  /** As in HTML, for `type`, `autocomplete`, `name` and `id`. */
  attributes?: Record<string, string>
  /** Left, top, width, height, from the start of the page. Given in order when it is missing. */
  box?: [number, number, number, number]
  children?: MadeUpNode[]
  /** When it is clicked; of a field, when Enter is pressed in it. */
  does?: FakeEffect
  /** For the role `Iframe`: what is in it. */
  frame?: { url: string; children: MadeUpNode[]; ownProcess?: true }
}

export interface FakePage {
  title: string
  children: MadeUpNode[]
  /** Said as it is instead of the tree of `children`. */
  tree?: unknown[]
  /** Never ends loading. */
  endless?: true
  /** Addresses of its parts, asked for as soon as it is shown. */
  loads?: string[]
  /** What goes wrong on it, as soon as it is shown. */
  errors?: string[]
  /** As soon as it is shown. */
  onShow?: FakeEffect
}

export interface FakeWeb {
  /** Made anew for each visit. */
  pages: Record<string, () => FakePage>
  redirects?: Record<string, string>
}

const text = (name: string): MadeUpNode => ({ role: 'StaticText', name })
const paragraph = (name: string): MadeUpNode => ({ role: 'paragraph', children: [text(name)] })
const heading = (name: string): MadeUpNode => ({ role: 'heading', children: [text(name)] })

export const FAKE_WEB: FakeWeb = {
  pages: {
    'https://form.example/': () => ({
      title: 'Send a message',
      children: [
        heading('Send a message'),
        { role: 'textbox', name: 'To', attributes: { type: 'text', name: 'to' } },
        { role: 'textbox', name: 'Message', attributes: { name: 'message' } },
        { role: 'checkbox', name: 'Send me a copy' },
        { role: 'button', name: 'Send', does: { go: 'https://form.example/sent' } },
      ],
    }),
    'https://form.example/sent': () => ({
      title: 'Sent',
      children: [
        heading('Your message was sent'),
        { role: 'link', name: 'Write another', does: { go: 'https://form.example/' } },
      ],
    }),
    'https://shop.example/': () => ({
      title: 'Example shop',
      children: [
        heading('Tea cups'),
        paragraph('A cup for tea, white, 0.3 litres.'),
        { role: 'button', name: 'Add to basket', does: { say: 'It is in your basket.' } },
        { role: 'link', name: 'Pay', does: { go: 'https://pay.example/' } },
        {
          role: 'Iframe',
          frame: {
            url: 'https://ads.example/cups',
            ownProcess: true,
            children: [{ role: 'link', name: 'Better cups' }],
          },
        },
      ],
    }),
    'https://pay.example/': () => ({
      title: 'Pay',
      children: [heading('Pay for your cups'), { role: 'button', name: 'Pay now' }],
    }),
    'https://sign-in.example/': () => ({
      title: 'Sign in',
      children: [
        heading('Sign in'),
        { role: 'textbox', name: 'Email', attributes: { type: 'email' } },
        { role: 'textbox', name: 'Password', attributes: { type: 'password' } },
        { role: 'textbox', name: 'Code', attributes: { autocomplete: 'one-time-code' } },
        { role: 'button', name: 'Sign in', does: { go: 'https://form.example/' } },
      ],
    }),
    'https://changing.example/': () => ({
      title: 'A page that changes',
      children: [
        {
          role: 'button',
          name: 'Next',
          does: {
            change: (page) => {
              page.children = [paragraph('You saw this once.'), { role: 'button', name: 'Delete' }]
            },
          },
        },
      ],
    }),
    'https://away.example/': () => ({
      title: 'Ways out',
      children: [
        { role: 'link', name: 'Another site', does: { go: 'https://shop.example/' } },
        { role: 'link', name: 'By a detour', does: { go: 'https://away.example/r' } },
        {
          role: 'link',
          name: 'In a new window',
          does: { go: 'https://pay.example/', window: true },
        },
      ],
    }),
  },
  redirects: {
    'https://away.example/r': 'https://pay.example/r',
    'https://pay.example/r': 'https://shop.example/',
  },
}
