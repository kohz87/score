import { z } from 'zod'

// Settings › Devices (decision 232, contract section 33): the door for the app, and the phones that are linked. The API of the
// app itself is in `phone-app.ts`.

export const DOOR_PORT = 8797
export const DOOR_PORT_MIN = 1024

/** A name or an address, as the person typed it. Nothing is looked up. */
export const OutsideHostSchema = z
  .string()
  .trim()
  .toLowerCase()
  .max(253)
  .regex(
    /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:[a-z][a-z0-9-]{0,61}[a-z0-9]|\d{1,3})$/,
    'Type a name like home.example.org or an address like 203.0.113.7, without https:// and without a port.',
  )

export const PhoneSettingsSchema = z
  .object({
    /** Approvals, questions and tasks that are stuck. */
    waits: z.boolean(),
    /** A task is done. */
    done: z.boolean(),
    /** Every finished message of an agent. */
    messages: z.boolean(),
    /** A notice only says that there is something. */
    hideDetails: z.boolean(),
    quiet: z
      .object({
        on: z.boolean(),
        from: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/),
        to: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/),
        /** The phone's own. */
        timezone: z.string().min(1).max(64),
      })
      .strict(),
  })
  .strict()
export type PhoneSettings = z.infer<typeof PhoneSettingsSchema>
export const FIRST_PHONE_SETTINGS: PhoneSettings = {
  ...{ waits: true, done: true, messages: false, hideDetails: true },
  quiet: { on: false, from: '22:00', to: '07:00', timezone: 'UTC' },
}

export const LinkedPhoneSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  linkedAt: z.iso.datetime(),
  lastSeenAt: z.iso.datetime().nullable(),
  /** From which side it came last. No address and no place on a map is kept. */
  lastPlace: z.enum(['home', 'outside']).nullable(),
  /** It is connected now. */
  here: z.boolean(),
  /** It has a second key that needs the fingerprint, so it can approve. */
  approves: z.boolean(),
})
export type LinkedPhone = z.infer<typeof LinkedPhoneSchema>

/** Where linking stands. The secret was in the one answer that began it, and is never told again. */
export const PhoneLinkSchema = z.object({
  id: z.uuid(),
  until: z.iso.datetime(),
  /** The phone that proved that it read the code, and waits for the person's yes. */
  asks: z.object({ name: z.string(), number: z.string().regex(/^\d{3} \d{3}$/) }).nullable(),
  /** That phone said that it stops, or its connection ended. A yes is refused from then on. */
  stopped: z.boolean(),
})
export type PhoneLink = z.infer<typeof PhoneLinkSchema>

/** What a phone changed about the agents, stopped on their screens or did in Knowledge (decisions 235, 237 and 238). It stays when the phone is removed. */
export const PhoneActSchema = z.object({
  at: z.iso.datetime(),
  /** The phone's name at that moment. */
  phone: z.string(),
  act: z.enum([
    ...(['pause', 'resume', 'pause_all', 'resume_all', 'model', 'stop'] as const),
    ...(['note_save', 'note_new', 'note_tag', 'note_move', 'note_delete'] as const),
    ...(['note_back', 'note_restore', 'fact_correct', 'fact_forget'] as const),
  ]),
  /** The agent's name; of `fact_…` the one that remembered it. Null: everyone, or a note. */
  agent: z.string().nullable(),
  /** Of `model`: "from … to …". Of `stop`: what was stopped, when it has a name. Of `note_…`: its path. Never what was forgotten. */
  detail: z.string().nullable(),
})
export type PhoneAct = z.infer<typeof PhoneActSchema>

export const DevicesSchema = z.object({
  door: z.object({
    on: z.boolean(),
    /** It is on and phones can connect. On and not open: see `trouble`. */
    open: z.boolean(),
    port: z.int(),
    trouble: z.enum(['port_taken', 'key_lost', 'failed']).nullable(),
    outside: z.object({ host: z.string(), port: z.int() }).nullable(),
    /** Addresses of this computer in the home network. */
    home: z.array(z.string()),
    /** Connections of the last 24 hours that brought no key Score knows; told when they are many. */
    strangers: z.int().nonnegative().nullable(),
    /** Score was put back from a backup, copied or moved to another folder: it was shut and every phone removed. Until a person opens it. */
    putBack: z.boolean(),
  }),
  phones: z.array(LinkedPhoneSchema),
  link: PhoneLinkSchema.nullable(),
  /** The newest of what phones changed, the last one first. */
  acts: z.array(PhoneActSchema).max(20),
})
export type Devices = z.infer<typeof DevicesSchema>

const password = z.string().min(1).max(1024)
export const PutDoorRequestSchema = z.discriminatedUnion('on', [
  z.object({ on: z.literal(true), password }).strict(),
  z.object({ on: z.literal(false) }).strict(),
])
export type PutDoorRequest = z.infer<typeof PutDoorRequestSchema>
/** Only while the door is shut. */
export const PutDoorAddressRequestSchema = z
  .object({
    port: z.int().min(DOOR_PORT_MIN).max(65535),
    outside: z
      .object({ host: OutsideHostSchema, port: z.int().min(1).max(65535) })
      .strict()
      .nullable(),
    password,
  })
  .strict()
export type PutDoorAddressRequest = z.infer<typeof PutDoorAddressRequestSchema>
export const DevicesPasswordRequestSchema = z.object({ password }).strict()

/** The only time that the code is told. `code` is the whole text of the QR. */
export const PhoneLinkCodeSchema = z.object({
  id: z.uuid(),
  code: z.string().min(1).max(2000),
  until: z.iso.datetime(),
})
export type PhoneLinkCode = z.infer<typeof PhoneLinkCodeSchema>
/** The number that stood on the card when the person said yes. */
export const ConfirmPhoneRequestSchema = z
  .object({ id: z.uuid(), number: z.string().regex(/^\d{3} \d{3}$/) })
  .strict()
export type ConfirmPhoneRequest = z.infer<typeof ConfirmPhoneRequestSchema>
