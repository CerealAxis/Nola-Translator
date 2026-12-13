#import <AppKit/AppKit.h>
#import <CoreGraphics/CoreGraphics.h>
#include <unistd.h>

int main(int argc, char **argv) {
  if (argc != 2) return 1;
  CGWindowID target = (CGWindowID)strtoul(argv[1], NULL, 10);
  if (!target) return 1;
  for (;;) {
    @autoreleasepool {
      NSArray *windows = CFBridgingRelease(CGWindowListCopyWindowInfo(
          kCGWindowListOptionIncludingWindow, target));
      NSDictionary *window = windows.firstObject;
      CGRect bounds;
      NSDictionary *rect = window[(__bridge NSString *)kCGWindowBounds];
      if (!rect || !CGRectMakeWithDictionaryRepresentation(
          (__bridge CFDictionaryRef)rect, &bounds)) return 1;
      pid_t pid = [window[(__bridge NSString *)kCGWindowOwnerPID] intValue];
      BOOL visible = [window[(__bridge NSString *)kCGWindowIsOnscreen] boolValue];
      BOOL active = [NSWorkspace sharedWorkspace].frontmostApplication.processIdentifier == pid;
      printf("{\"identity\":\"%u:%d\",\"available\":%s,\"foreground\":%s,"
             "\"x\":%.0f,\"y\":%.0f,\"width\":%.0f,\"height\":%.0f}\n",
             target, pid, visible ? "true" : "false", active ? "true" : "false",
             bounds.origin.x, bounds.origin.y, bounds.size.width, bounds.size.height);
      if (fflush(stdout)) return 0;
    }
    usleep(150000);
  }
}
