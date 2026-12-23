import { useState } from 'react'
import { SettingRow, SettingSwitch } from '../../bold/SettingRow.tsx'
import {
  notificationPermission,
  requestNotificationPermission,
  showNotification,
} from '../../notifications/deliver.ts'
import {
  notificationKinds,
  readNotificationPrefs,
  saveNotificationPrefs,
  type NotificationKind,
  type NotificationPrefs,
} from '../../notifications/prefs.ts'

/** Settings › Notifications: per device, so each phone or computer chooses for itself. */
export function NotificationsSection() {
  const [prefs, setPrefs] = useState<NotificationPrefs>(readNotificationPrefs)
  const [permission, setPermission] = useState(notificationPermission)
  const [notice, setNotice] = useState('')
  const change = (next: NotificationPrefs) => {
    setPrefs(next)
    saveNotificationPrefs(next)
  }
  // Asking for permission is only ever done from this click.
  async function turnOn() {
    const result = await requestNotificationPermission()
    setPermission(result)
    if (result === 'granted') {
      change({ ...prefs, enabled: true })
      setNotice('')
    } else if (result === 'denied') {
      setNotice(
        'This browser blocked notifications for Score. Allow them in its site settings, then try again.',
      )
    }
  }
  const on = prefs.enabled && permission === 'granted'
  return (
    <section id="notifications" className="bold-notify" aria-labelledby="settings-notifications">
      <h2 id="settings-notifications">Notifications</h2>
      <section className="card setrows" aria-labelledby="notifications-where">
        <h3 id="notifications-where">Where</h3>
        <SettingRow
          name="This device"
          hint="Arrives while Score is open in a tab or an app window, also in the background. Delivery when Score is closed (push) is not available yet."
        >
          {permission !== 'unsupported' && (
            <button
              type="button"
              className="btn"
              onClick={() => (on ? change({ ...prefs, enabled: false }) : void turnOn())}
              aria-label={`Turn ${on ? 'off' : 'on'} notifications on this device`}
            >
              Turn {on ? 'off' : 'on'}
            </button>
          )}
        </SettingRow>
        {on && (
          <SettingRow name="Test" hint="Shows one now, on this device.">
            <button
              type="button"
              className="btn ghost"
              aria-label="Send a test notification"
              onClick={() =>
                void showNotification(
                  {
                    kind: 'approvals',
                    title: 'Score notifications work',
                    body: 'This is a test. Tap it to open Score.',
                    url: '/b',
                    tag: 'test',
                  },
                  () => {},
                )
              }
            >
              Send a test
            </button>
          </SettingRow>
        )}
        {permission === 'unsupported' && (
          <p role="status">
            This browser can’t show notifications. On an iPhone or iPad, add Score to the Home
            Screen first (Share, then Add to Home Screen) and open it from there.
          </p>
        )}
        {permission === 'denied' && !notice && (
          <p role="status">Notifications are blocked for Score in this browser’s settings.</p>
        )}
        {notice && <p role="alert">{notice}</p>}
      </section>
      <section className="card setrows" aria-labelledby="notifications-what">
        <h3 id="notifications-what">What</h3>
        <fieldset disabled={!on} aria-labelledby="notifications-what">
          {notificationKinds.map(({ kind, label, hint }) => (
            <SettingSwitch
              key={kind}
              name={label}
              hint={hint}
              on={prefs.kinds[kind]}
              onChange={(chosen) =>
                change({
                  ...prefs,
                  kinds: { ...prefs.kinds, [kind satisfies NotificationKind]: chosen },
                })
              }
            />
          ))}
          <SettingSwitch
            name="Show message previews"
            hint="Off by default: notifications then say who and what, never the message itself."
            on={prefs.previews}
            onChange={(previews) => change({ ...prefs, previews })}
          />
        </fieldset>
        {!on && permission !== 'unsupported' && (
          <p className="small muted">Turn on this device first, then choose.</p>
        )}
      </section>
    </section>
  )
}
