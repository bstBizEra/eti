import { NOTIFICATION_TITLES, notificationTitle, toInboxPage } from '../notifications';

// ADR-096: the native inbox shows only well-formed rows, the system reference and a known
// title; anything else from the server is dropped or replaced by a neutral fallback.
const id = '00000000-0000-4000-8000-0000000000aa';

describe('inbox page parsing', () => {
  it('keeps well-formed rows and reads the unread count', () => {
    const page = toInboxPage({
      items: [
        {
          id,
          titleKey: 'notifications.claim.decided',
          params: { reference: 'CLM-2026-1A2B' },
          createdAt: '2026-12-13T08:00:00.000Z',
          readAt: null,
        },
        {
          id: id.replace('aa', 'bb'),
          titleKey: 'notifications.application.submitted',
          params: {},
          createdAt: '2026-12-12T08:00:00.000Z',
          readAt: '2026-12-12T09:00:00.000Z',
        },
      ],
      nextCursor: 'abc',
      unread: 1,
    });
    expect(page).toEqual({
      items: [
        {
          id,
          titleKey: 'notifications.claim.decided',
          reference: 'CLM-2026-1A2B',
          createdAt: '2026-12-13T08:00:00.000Z',
          read: false,
        },
        {
          id: id.replace('aa', 'bb'),
          titleKey: 'notifications.application.submitted',
          reference: null,
          createdAt: '2026-12-12T08:00:00.000Z',
          read: true,
        },
      ],
      nextCursor: 'abc',
      unread: 1,
    });
  });

  it('drops malformed rows and never shows a non-reference value', () => {
    const page = toInboxPage({
      items: [
        { id: 'not-a-uuid', titleKey: 'x', createdAt: '2026-12-13T08:00:00Z' },
        { id, titleKey: 42, createdAt: '2026-12-13T08:00:00Z' },
        { id, titleKey: 'x', createdAt: 'yesterday' },
        {
          id,
          titleKey: 'x',
          createdAt: '2026-12-13T08:00:00Z',
          params: { reference: 'Somchai P.' },
        },
        null,
      ],
      unread: -3,
    });
    expect(page.items).toHaveLength(1);
    expect(page.items[0].reference).toBeNull();
    expect(page.unread).toBe(0);
    expect(toInboxPage(undefined)).toEqual({ items: [], nextCursor: null, unread: 0 });
  });

  it('names known kinds and falls back for unknown ones', () => {
    expect(notificationTitle('notifications.sos.acknowledged')).toBe(
      'Your SOS was received by the help desk',
    );
    expect(notificationTitle('notifications.something.new')).toBe('Update');
    expect(notificationTitle('__proto__')).toBe('Update');
    expect(Object.keys(NOTIFICATION_TITLES).every((k) => k.startsWith('notifications.'))).toBe(
      true,
    );
  });
});
