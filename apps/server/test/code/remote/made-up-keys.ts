// Texts with the shape of a key and nothing behind them. Put together here, so that no whole one stands in the repository.
const body = 'aB3dE5gH7jK9mN1pQ3sT5vW7yZ9bC1dF3gH5'
const line = (n: number) =>
  `${'MIIEvQIBADANBgkqhkiG9w0BAQEFAASC'.repeat(2).slice(n)}${'A1b2'.slice(0, n)}`
export const MADE_UP = {
  oneLine: [['ghp', body].join('_'), ['AKIA', 'ABCDEFGHIJ123456'].join('')],
  pem: ['-----BEGIN PRIVATE KEY-----', line(0), line(1), line(2), '-----END PRIVATE KEY-----'],
}
