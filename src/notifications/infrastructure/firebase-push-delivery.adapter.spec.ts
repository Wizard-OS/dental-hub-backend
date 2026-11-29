import type { Message } from 'firebase-admin/messaging';
import { getMessaging } from 'firebase-admin/messaging';

import type { NotificationRecord } from '../application/notifications.port';

import { FirebasePushDeliveryAdapter } from './firebase-push-delivery.adapter';

jest.mock('firebase-admin/app', () => ({
  getApps: () => [{}],
}));
jest.mock('firebase-admin/messaging', () => ({
  getMessaging: jest.fn(),
}));

const notification: NotificationRecord = {
  id: 'notification-1',
  userId: 'user-1',
  title: 'Appointment reminder',
  body: 'Your appointment starts soon.',
  data: { category: 'appointment', count: 2 },
  isRead: false,
  isDismissed: false,
  createdAt: new Date('2026-11-28T00:00:00Z'),
};

describe('FirebasePushDeliveryAdapter', () => {
  const sendEach = jest.fn<Promise<unknown>, [Message[]]>();

  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(getMessaging).mockReturnValue({ sendEach } as never);
  });

  it('routes mixed legacy tokens and installation IDs to the correct Firebase fields', async () => {
    sendEach.mockResolvedValue({
      responses: [{ success: true }, { success: true }],
    });

    const result = await new FirebasePushDeliveryAdapter().send(
      [
        { token: 'old-token', platform: 'android' },
        { token: 'new-fid', platform: 'ios', tokenType: 'fid' },
      ],
      notification,
    );

    expect(sendEach).toHaveBeenCalledWith([
      expect.objectContaining({ token: 'old-token' }),
      expect.objectContaining({ fid: 'new-fid' }),
    ]);
    expect(sendEach.mock.calls[0][0][0]).not.toHaveProperty('fid');
    expect(sendEach.mock.calls[0][0][1]).not.toHaveProperty('token');
    expect(sendEach).toHaveBeenCalledWith(
      expect.arrayContaining([
        expect.objectContaining({
          notification: { title: notification.title, body: notification.body },
          data: {
            title: notification.title,
            body: notification.body,
            category: 'appointment',
            count: '2',
            notificationId: notification.id,
          },
          android: {
            priority: 'high',
            notification: { channelId: 'dentalhub_high_importance' },
          },
        }),
      ]),
    );
    expect(result).toEqual({
      acceptedCount: 2,
      failedCount: 0,
      invalidTokens: [],
    });
  });

  it('removes unregistered FIDs and legacy tokens without removing transient failures', async () => {
    sendEach.mockResolvedValue({
      responses: [
        {
          success: false,
          error: { code: 'messaging/installation-id-not-registered' },
        },
        {
          success: false,
          error: { code: 'messaging/registration-token-not-registered' },
        },
        { success: false, error: { code: 'messaging/server-unavailable' } },
      ],
    });

    const result = await new FirebasePushDeliveryAdapter().send(
      [
        { token: 'expired-fid', platform: 'android', tokenType: 'fid' },
        { token: 'expired-token', platform: 'ios', tokenType: 'fcm' },
        { token: 'retry-fid', platform: 'android', tokenType: 'fid' },
      ],
      notification,
    );

    expect(result).toEqual({
      acceptedCount: 0,
      failedCount: 3,
      invalidTokens: ['expired-fid', 'expired-token'],
    });
  });

  it('splits delivery at Firebase’s 500-message limit', async () => {
    sendEach.mockResolvedValueOnce({
      responses: Array.from({ length: 500 }, () => ({ success: true })),
    });
    sendEach.mockResolvedValueOnce({ responses: [{ success: true }] });

    const result = await new FirebasePushDeliveryAdapter().send(
      Array.from({ length: 501 }, (_, index) => ({
        token: `fid-${index}`,
        platform: 'android' as const,
        tokenType: 'fid' as const,
      })),
      notification,
    );

    expect(sendEach).toHaveBeenCalledTimes(2);
    expect(sendEach.mock.calls[0][0]).toHaveLength(500);
    expect(sendEach.mock.calls[1][0]).toHaveLength(1);
    expect(result).toEqual({
      acceptedCount: 501,
      failedCount: 0,
      invalidTokens: [],
    });
  });
});
