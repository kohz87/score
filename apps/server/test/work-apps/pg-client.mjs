// As much of PostgreSQL's protocol as a test needs: sign in with SCRAM-SHA-256 and one plain query. Used inside a box.
import { createHash, createHmac, pbkdf2Sync, randomBytes } from 'node:crypto'
import { connect } from 'node:net'

const hash = (bytes) => createHash('sha256').update(bytes).digest()
const mac = (key, text) => createHmac('sha256', key).update(text).digest()
const text = (words) => Buffer.from(`${words}\0`)
const message = (kind, body) => {
  const size = Buffer.alloc(4)
  size.writeInt32BE(body.length + 4)
  return Buffer.concat([Buffer.from(kind), size, body])
}
const number = (value) => {
  const bytes = Buffer.alloc(4)
  bytes.writeInt32BE(value)
  return bytes
}

/** The rows, each a list of texts. */
export function query(address, sql) {
  const { hostname, port, username, password, pathname } = new URL(address)
  return new Promise((resolve, reject) => {
    const line = connect({ host: hostname, port: Number(port) })
    const rows = []
    const nonce = randomBytes(18).toString('base64')
    let kept = Buffer.alloc(0)
    let asked = false
    const mine = `n=,r=${nonce}`
    line.on('error', reject)
    line.on('connect', () => {
      const body = Buffer.concat([number(196608), text('user'), text(username), text('database'), text(pathname.slice(1)), Buffer.alloc(1)]) // prettier-ignore
      line.write(message('', body))
    })
    const on = {
      R(body) {
        const kind = body.readInt32BE(0)
        const rest = body.subarray(4).toString()
        if (kind === 10) {
          const first = Buffer.from(`n,,${mine}`)
          line.write(message('p', Buffer.concat([text('SCRAM-SHA-256'), number(first.length), first]))) // prettier-ignore
        } else if (kind === 11) {
          const [r, s, i] = rest.split(',').map((part) => part.slice(2))
          const salted = pbkdf2Sync(password, Buffer.from(s, 'base64'), Number(i), 32, 'sha256')
          const key = mac(salted, 'Client Key')
          const proof = mac(hash(key), `${mine},${rest},c=biws,r=${r}`)
          const sent = key.map((byte, at) => byte ^ proof[at]).toString('base64')
          line.write(message('p', Buffer.from(`c=biws,r=${r},p=${sent}`)))
        }
      },
      Z() {
        if (asked) return (line.end(), resolve(rows))
        asked = true
        line.write(message('Q', text(sql)))
      },
      D(body) {
        const row = []
        let at = 2
        for (let n = body.readInt16BE(0); n > 0; n -= 1) {
          const size = body.readInt32BE(at)
          row.push(size < 0 ? null : body.subarray(at + 4, at + 4 + size).toString())
          at += 4 + Math.max(size, 0)
        }
        rows.push(row)
      },
      E(body) {
        line.destroy()
        reject(new Error(/\0M([^\0]*)/.exec(body.toString())?.[1]))
      },
    }
    line.on('data', (bytes) => {
      kept = Buffer.concat([kept, bytes])
      while (kept.length >= 5 && kept.length > kept.readInt32BE(1)) {
        const end = 1 + kept.readInt32BE(1)
        const [kind, body] = [String.fromCharCode(kept[0]), kept.subarray(5, end)]
        kept = kept.subarray(end)
        on[kind]?.(body)
      }
    })
  })
}
