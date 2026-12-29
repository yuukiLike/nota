import { requireOptionalNativeModule } from 'expo'
import * as SecureStore from 'expo-secure-store'
import { AppleWriter } from '@nota/client/apple'
import { eventKit } from './eventKit'

// Expo Go lacks the module. Importing its JS wrapper unconditionally throws at startup.
export const apple = requireOptionalNativeModule('ExpoCalendar')
  ? new AppleWriter(eventKit(require('expo-calendar/legacy') as typeof import('expo-calendar/legacy')), {
      get: SecureStore.getItemAsync,
      set: (key, value) =>
        SecureStore.setItemAsync(key, value, {
          keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
        }),
      remove: SecureStore.deleteItemAsync,
    })
  : undefined
