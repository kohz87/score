import type { FakeWeb } from './fake-pages.ts'

/** The app that fake mode's agents work on, at any address: two pages, a button that a narrow page cuts off, and an error. */
export const fakeApp = (site: string): FakeWeb => {
  const { origin } = new URL(site)
  return {
    pages: {
      [`${origin}/`]: () => ({
        title: 'Orders',
        children: [
          { role: 'heading', children: [{ role: 'StaticText', name: 'Orders' }] },
          { role: 'paragraph', children: [{ role: 'StaticText', name: 'Two orders wait.' }] },
          { role: 'link', name: 'New order', does: { go: `${origin}/orders/new` } },
          { role: 'link', name: 'Sign in', does: { go: `${origin}/sign-in` } },
          { role: 'link', name: 'Help', does: { go: 'https://shop.example/' } },
        ],
      }),
      [`${origin}/orders/new`]: () => ({
        title: 'New order',
        errors: ['TypeError: total is not a function'],
        children: [
          { role: 'heading', children: [{ role: 'StaticText', name: 'New order' }] },
          { role: 'textbox', name: 'Amount', attributes: { type: 'text' } },
          { role: 'button', name: 'Send', box: [300, 200, 160, 40], does: { go: `${origin}/` } },
        ],
      }),
      [`${origin}/sign-in`]: () => ({
        title: 'Sign in',
        children: [
          { role: 'heading', children: [{ role: 'StaticText', name: 'Sign in' }] },
          { role: 'textbox', name: 'Email', attributes: { type: 'email' } },
          { role: 'textbox', name: 'Password', attributes: { type: 'password' } },
          { role: 'button', name: 'Sign in', does: { go: `${origin}/` } },
        ],
      }),
    },
  }
}
