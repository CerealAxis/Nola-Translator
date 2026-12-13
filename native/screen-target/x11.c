#include <X11/Xatom.h>
#include <X11/Xlib.h>
#include <stdio.h>
#include <stdlib.h>
#include <unistd.h>

static unsigned long property(Display *display, Window window, Atom key, Atom type) {
  Atom actual;
  int bits;
  unsigned long count, remaining;
  unsigned char *data = NULL;
  unsigned long value = 0;
  if (XGetWindowProperty(display, window, key, 0, 1, False, type,
                         &actual, &bits, &count, &remaining, &data) == Success
      && actual == type && bits == 32 && count == 1 && data)
    value = *(unsigned long *)data;
  if (data) XFree(data);
  return value;
}

int main(int argc, char **argv) {
  if (argc != 2) return 1;
  const Window id = strtoul(argv[1], NULL, 10);
  Display *display = XOpenDisplay(NULL);
  if (!display || !id) return 1;
  const Window root = DefaultRootWindow(display);
  const Atom pid = XInternAtom(display, "_NET_WM_PID", False);
  const Atom active = XInternAtom(display, "_NET_ACTIVE_WINDOW", False);
  XSelectInput(display, id, StructureNotifyMask);
  for (;;) {
    XEvent event;
    while (XPending(display)) {
      XNextEvent(display, &event);
      if (event.type == DestroyNotify) return 0;
    }
    XWindowAttributes attrs;
    Window child;
    int x, y;
    if (!XGetWindowAttributes(display, id, &attrs)
        || !XTranslateCoordinates(display, id, root, 0, 0, &x, &y, &child)) break;
    printf("{\"identity\":\"%lu:%lu\",\"available\":%s,\"foreground\":%s,"
           "\"x\":%d,\"y\":%d,\"width\":%d,\"height\":%d}\n",
           id, property(display, id, pid, XA_CARDINAL),
           attrs.map_state == IsViewable ? "true" : "false",
           property(display, root, active, XA_WINDOW) == id ? "true" : "false",
           x, y, attrs.width, attrs.height);
    if (fflush(stdout)) break;
    usleep(150000);
  }
  XCloseDisplay(display);
  return 0;
}
