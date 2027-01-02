/** Tells React that this environment can run act(), which is what lets a render test drive
 *  state updates deterministically. React Testing Library expects it to be set before any
 *  component renders. */
global.IS_REACT_ACT_ENVIRONMENT = true;

/* global jest */
// expo-notifications 58 subscribes on import, and jest-expo's native mock returns no subscription to remove.
jest.mock('expo-notifications/build/NotificationsHandlerModule', () => ({
  __esModule: true,
  default: { addListener: () => ({ remove() {} }), handleNotificationAsync: async () => {} },
}));
