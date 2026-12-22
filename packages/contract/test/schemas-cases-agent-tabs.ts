// RT.R4: requests of the skills and memory tabs (contract section 8), and the team's skills (section 25).
const digest = 'a'.repeat(64)
const file = { path: 'SKILL.md', text: '---\nname: release-notes\n---\nWrite them.' }
const skill = {
  name: 'release-notes',
  description: 'How we write release notes.',
  digest,
  files: [{ path: 'SKILL.md', bytes: 40 }],
  agents: ['builder'],
  updatedAt: '2026-12-23T00:00:00.000Z',
}

export const agentTabCases = [
  ['AddMemorySchema', { text: 'Demos are on Friday.' }, { text: '  ' }],
  ['MemoryIdSchema', 'm-0123456789ab', 'x-0123456789ab'],
  ['MemoryQuerySchema', { q: 'friday', cursor: '20' }, { cursor: 'next' }],
  ['PatchSkillSchema', { enabled: true }, { enabled: 'yes' }],
  ['SkillNameSchema', 'release-notes', '../release-notes'],
  ['TeamSkillNameSchema', 'release-notes', 'Release notes'],
  ['TeamSkillSchema', skill, { ...skill, digest: undefined }],
  ['TeamSkillsResponseSchema', { items: [skill] }, { items: [{ ...skill, name: '' }] }],
  ['TeamSkillFileSchema', file, { path: 'SKILL.md' }],
  ['PutTeamSkillRequestSchema', { files: [file], baseDigest: digest }, { files: [] }],
  ['TeamSkillFileQuerySchema', { path: 'references/style.md' }, { path: '' }],
  ['TeamSkillRemovedSchema', { name: 'release-notes' }, { name: '-' }],
] as const
