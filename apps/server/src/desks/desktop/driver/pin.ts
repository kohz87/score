// The only program that may operate a Linux desktop, and the only place it comes from (decision 264). The owner allowed this one, with
// the parts of it that are outside Score's licence list: as it is, as a program of its own, fetched from its official release after a
// person's press. Nothing of it is in this repository. Another version is another decision to look at, and needs the real test.

export interface DriverPin {
  version: string
  /** Where the release lies, and the one place that this address may lead to. */
  origin: string
  path: string
  leadsTo: string
  archive: { bytes: number; sha256: string }
  /** The one file that is taken out of it. */
  file: { name: string; bytes: number; sha256: string }
  /** For the person: whose it is, and under which licences. */
  source: string
  licences: readonly { name: string; what: string }[]
}

const NAME = 'cua-driver-rs-0.86.0-linux-x86_64'
export const DRIVER_PIN: DriverPin = {
  version: '0.86.0',
  origin: 'https://github.com',
  path: `/trycua/cua/releases/download/cua-driver-rs-v0.86.0/${NAME}.tar.gz`,
  leadsTo: 'https://release-assets.githubusercontent.com',
  archive: {
    bytes: 31_395_692,
    sha256: '5f04da032eebf2fa6c6b5fa10c05f11aff2700dac2906a04f8d26b194da52316',
  },
  file: {
    name: `${NAME}/cua-driver`,
    bytes: 38_760_256,
    sha256: '6b15c2266cb90866ac1ffca7080820efdc07813451ca956294d7b7da41efa21e',
  },
  source: 'https://github.com/trycua/cua',
  licences: [
    { name: 'MIT', what: 'Cua Driver itself' },
    { name: 'MPL-2.0', what: 'uniffi and option-ext, which are inside the program' },
    { name: 'LGPL-2.1-or-later', what: 'a KDE protocol file, from which a part was generated' },
    { name: 'OFL-1.1', what: 'the font Inter' },
  ],
}
