import fc from 'fast-check'
import { expect, test } from 'vitest'
import { boardOfRoom, newBoardRoomId } from '../../../src/domain/boards/board-room-id.ts'
import { setChatModel, chatModelsOfAgent } from '../../../src/domain/chat-models.ts'
import { deleteRoom } from '../../../src/domain/room-delete.ts'
import { readAllRooms, readRoom } from '../../../src/domain/rooms.ts'
import { directChat } from '../../../src/domain/work/direct-chat.ts'
import { desk } from './helpers.ts'

test('the id of a chat says which board it belongs to, whatever the board is called inside, and no other room’s id does', () => {
  fc.assert(
    fc.property(fc.string({ minLength: 1, maxLength: 100 }), fc.uuid(), (board, other) => {
      const [one, two] = [newBoardRoomId(board), newBoardRoomId(board)]
      expect([boardOfRoom(one), boardOfRoom(two)]).toEqual([board, board])
      expect(one).not.toBe(two)
      expect(boardOfRoom(other)).toBeNull()
    }),
  )
})

const AGENTS = ['builder', 'designer'].map((id) => ({ id, name: id }))
const act = fc.oneof(
  ...[fc.constant('ask' as const), fc.constant('delete chat' as const)].map((does) =>
    fc.record({ does, board: fc.nat(1), agent: fc.nat(1) }),
  ),
  fc.record({
    does: fc.constant('rename' as const),
    board: fc.nat(1),
    // Few names, so that two boards often have the same one.
    name: fc.constantFrom('Plan', 'Plan · builder', 'Retro', 'Plan 2'),
  }),
)

test('however boards are asked, renamed and their chats deleted: one chat for each board and agent, a new one after a delete, all names different, and a model stays in its own chat', async () => {
  const { boards, db } = desk()
  const at = new Date().toISOString()
  const own = directChat(db.sqlite, 'builder', at, [])
  await fc.assert(
    fc.asyncProperty(fc.array(act, { maxLength: 25 }), async (acts) => {
      const ids = [(await boards.make('Plan')).id, (await boards.make('Plan')).id]
      const chats = new Map<string, string>()
      const gone = new Set<string>()
      const names = ['Plan', 'Plan']
      for (const one of acts) {
        if (one.does === 'rename') {
          names[one.board] = one.name
          await boards.rename(ids[one.board]!, one.name)
        } else {
          const [board, agent] = [ids[one.board]!, AGENTS[one.agent]!]
          const key = `${board} ${agent.id}`
          const known = chats.get(key)
          if (one.does === 'ask') {
            const { room, made } = await boards.chat(board, agent)
            expect(made).toBe(known === undefined)
            expect(room.id).toBe(known ?? room.id)
            expect(gone.has(room.id)).toBe(false)
            expect(room).toMatchObject({ boardId: board, members: [agent.id] })
            chats.set(key, room.id)
            const model = { model: room.id, provider: null, label: room.id }
            setChatModel(db.sqlite, room.id, agent.id, model, at)
          } else if (known !== undefined) {
            const { name } = readRoom(db.sqlite, known, at)
            deleteRoom(db.sqlite, known, name, at)
            gone.add(known)
            chats.delete(key)
          }
        }
        const rooms = readAllRooms(db.sqlite, at).filter(({ id }) => id !== own)
        expect(rooms.map(({ id }) => id).sort()).toEqual([...chats.values()].sort())
        expect(new Set(rooms.map(({ name }) => name)).size).toBe(rooms.length)
        for (const room of rooms)
          expect(room.name.startsWith(`Board: ${names[ids.indexOf(room.boardId!)]}`)).toBe(true)
        for (const { id } of AGENTS)
          for (const set of chatModelsOfAgent(db.sqlite, id)) {
            expect(set.model).toBe(set.roomId)
            expect(set.roomId).not.toBe(own)
          }
      }
      // A deleted board leaves its chats; the next round begins with none.
      for (const id of ids) await boards.remove(id)
      for (const id of chats.values()) {
        const { name } = readRoom(db.sqlite, id, at)
        deleteRoom(db.sqlite, id, name, at)
      }
    }),
    { numRuns: 40 },
  )
}, 60_000)
