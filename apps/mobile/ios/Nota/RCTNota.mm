#import <AVFoundation/AVFoundation.h>
#import <UserNotifications/UserNotifications.h>
#import <React-RCTAppDelegate/RCTDefaultReactNativeFactoryDelegate.h>
#import <NotaSpec/NotaSpec.h>
#import <React/RCTInvalidating.h>
#import "Nota-Swift.h"

@interface RCTNota : NSObject <NativeNotaSpec, RCTInvalidating>
@end

@implementation RCTNota {
  NotaStorage *_storage;
  NotaAudio *_audio;
}

+ (NSString *)moduleName { return @"NativeNota"; }

- (instancetype)init {
  if ((self = [super init])) {
    _storage = [NotaStorage new];
    _audio = [NotaAudio new];
  }
  return self;
}

- (NSString *)randomUUID {
  return NSUUID.UUID.UUIDString.lowercaseString;
}

- (void)invalidate {
  NotaAudio *audio = _audio;
  dispatch_async(dispatch_get_main_queue(), ^{
    [audio cancelCapture];
    [audio stopPlayback];
  });
}

- (void)readSecret:(NSString *)key
           resolve:(RCTPromiseResolveBlock)resolve
            reject:(RCTPromiseRejectBlock)reject {
  [_storage readSecret:key resolve:resolve reject:reject];
}

- (void)writeSecret:(NSString *)key
              value:(NSString *)value
            resolve:(RCTPromiseResolveBlock)resolve
             reject:(RCTPromiseRejectBlock)reject {
  [_storage writeSecret:key value:value resolve:resolve reject:reject];
}

- (void)removeSecret:(NSString *)key
             resolve:(RCTPromiseResolveBlock)resolve
              reject:(RCTPromiseRejectBlock)reject {
  [_storage removeSecret:key resolve:resolve reject:reject];
}

- (void)writeRetry:(NSString *)data
             scope:(NSString *)scope
           resolve:(RCTPromiseResolveBlock)resolve
            reject:(RCTPromiseRejectBlock)reject {
  [_storage writeRetry:data scope:scope resolve:resolve reject:reject];
}

- (void)readRetry:(NSString *)scope
          resolve:(RCTPromiseResolveBlock)resolve
           reject:(RCTPromiseRejectBlock)reject {
  [_storage readRetry:scope resolve:resolve reject:reject];
}

- (void)clearRetry:(RCTPromiseResolveBlock)resolve
            reject:(RCTPromiseRejectBlock)reject {
  [_storage clearRetry:resolve reject:reject];
}

- (void)requestMicrophone:(RCTPromiseResolveBlock)resolve
                   reject:(RCTPromiseRejectBlock)reject {
  dispatch_async(dispatch_get_main_queue(), ^{
    [self->_audio requestMicrophone:resolve reject:reject];
  });
}

- (void)startCapture:(RCTPromiseResolveBlock)resolve
              reject:(RCTPromiseRejectBlock)reject {
  dispatch_async(dispatch_get_main_queue(), ^{
    [self->_audio startCapture:resolve reject:reject];
  });
}

- (void)stopCapture:(RCTPromiseResolveBlock)resolve
             reject:(RCTPromiseRejectBlock)reject {
  dispatch_async(dispatch_get_main_queue(), ^{
    [self->_audio stopCapture:resolve reject:reject];
  });
}

- (void)cancelCapture {
  dispatch_async(dispatch_get_main_queue(), ^{
    [self->_audio cancelCapture];
  });
}

- (void)playAudio:(NSString *)wav
          resolve:(RCTPromiseResolveBlock)resolve
           reject:(RCTPromiseRejectBlock)reject {
  dispatch_async(dispatch_get_main_queue(), ^{
    [self->_audio playAudio:wav resolve:resolve reject:reject];
  });
}

- (void)stopPlayback {
  dispatch_async(dispatch_get_main_queue(), ^{
    [self->_audio stopPlayback];
  });
}

- (std::shared_ptr<facebook::react::TurboModule>)getTurboModule:
    (const facebook::react::ObjCTurboModule::InitParams &)params {
  return std::make_shared<facebook::react::NativeNotaSpecJSI>(params);
}

@end

@interface RCTNotaApple : NSObject <NativeAppleSpec>
@end

@implementation RCTNotaApple {
  NotaApple *_apple;
}

+ (NSString *)moduleName { return @"NativeApple"; }

- (instancetype)init {
  if ((self = [super init])) {
    _apple = [NotaApple new];
  }
  return self;
}

- (void)requestAccess:(BOOL)calendar
              resolve:(RCTPromiseResolveBlock)resolve
               reject:(RCTPromiseRejectBlock)reject {
  [_apple requestAccess:calendar resolve:resolve reject:reject];
}

- (void)defaultCalendar:(RCTPromiseResolveBlock)resolve
                 reject:(RCTPromiseRejectBlock)reject {
  [_apple defaultCalendar:resolve reject:reject];
}

- (void)saveEvent:(NSString *)list
            title:(NSString *)title
            start:(double)start
              end:(double)end
     alarmMinutes:(double)alarmMinutes
          resolve:(RCTPromiseResolveBlock)resolve
           reject:(RCTPromiseRejectBlock)reject {
  [_apple saveEvent:list title:title start:start end:end alarmMinutes:alarmMinutes resolve:resolve reject:reject];
}

- (void)saveReminder:(NSString *)title
                 due:(double)due
             resolve:(RCTPromiseResolveBlock)resolve
              reject:(RCTPromiseRejectBlock)reject {
  [_apple saveReminder:title due:due resolve:resolve reject:reject];
}

- (void)hasItem:(BOOL)calendar
             id:(NSString *)identifier
        resolve:(RCTPromiseResolveBlock)resolve
         reject:(RCTPromiseRejectBlock)reject {
  [_apple hasItem:calendar id:identifier resolve:resolve reject:reject];
}

- (void)notificationPermission:(BOOL)request
                       resolve:(RCTPromiseResolveBlock)resolve
                        reject:(RCTPromiseRejectBlock)reject {
  [_apple notificationPermission:request resolve:resolve reject:reject];
}

- (void)pendingNotifications:(RCTPromiseResolveBlock)resolve
                      reject:(RCTPromiseRejectBlock)reject {
  [_apple pendingNotifications:resolve reject:reject];
}

- (void)scheduleNotification:(NSString *)identifier
                       title:(NSString *)title
                          at:(double)at
                     resolve:(RCTPromiseResolveBlock)resolve
                      reject:(RCTPromiseRejectBlock)reject {
  [_apple scheduleNotification:identifier title:title at:at resolve:resolve reject:reject];
}

- (void)cancelNotification:(NSString *)identifier
                   resolve:(RCTPromiseResolveBlock)resolve
                    reject:(RCTPromiseRejectBlock)reject {
  [_apple cancelNotification:identifier resolve:resolve reject:reject];
}

- (void)dismissDelivered:(NSString *)prefix
                 resolve:(RCTPromiseResolveBlock)resolve
                  reject:(RCTPromiseRejectBlock)reject {
  [_apple dismissDelivered:prefix resolve:resolve reject:reject];
}

- (std::shared_ptr<facebook::react::TurboModule>)getTurboModule:
    (const facebook::react::ObjCTurboModule::InitParams &)params {
  return std::make_shared<facebook::react::NativeAppleSpecJSI>(params);
}

@end
