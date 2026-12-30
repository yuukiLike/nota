import { TurboModuleRegistry, type TurboModule } from 'react-native'

// Only loaded by iOS adapters. Time arguments are Unix milliseconds.
export interface Spec extends TurboModule {
  requestAccess(calendar: boolean): Promise<boolean>
  defaultCalendar(): Promise<{ id: string; allowsModifications: boolean }>
  saveEvent(
    list: string,
    title: string,
    start: number,
    end: number,
    alarmMinutes: number,
  ): Promise<string>
  saveReminder(title: string, due: number): Promise<string>
  hasItem(calendar: boolean, id: string): Promise<boolean>
  notificationPermission(request: boolean): Promise<string>
  pendingNotifications(): Promise<string[]>
  scheduleNotification(id: string, title: string, at: number): Promise<void>
  cancelNotification(id: string): Promise<void>
  dismissDelivered(prefix: string): Promise<void>
}

export default TurboModuleRegistry.getEnforcing<Spec>('NativeApple')
