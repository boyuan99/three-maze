"""Presses Alt + F4 in a window as Windows sends these keys. Electron's own input events cannot do that: of them
nothing is left for Windows, which makes the closing of a window of the two keys. Only the thread of that window
takes Alt for held, not the keyboard of the PC, so nobody else gets a key. No third-party packages.

  alt_f4.py <handle of a window on this desktop>
"""
import ctypes
import sys
import time
from ctypes import wintypes as wt

u32 = ctypes.WinDLL("user32")
u32.PostMessageW.argtypes = [wt.HWND, wt.UINT, wt.WPARAM, wt.LPARAM]
u32.GetWindowThreadProcessId.argtypes = [wt.HWND, ctypes.c_void_p]

WM_SYSKEYDOWN, WM_SYSKEYUP = 0x104, 0x105
VK_MENU, VK_LMENU, VK_F4 = 0x12, 0xA4, 0x73
F4 = 0x3E << 16 | 1  # its place on the keyboard, pressed once
ALT_IS_DOWN = 1 << 29


def main(window):
    thread = u32.GetWindowThreadProcessId(window, None)
    own = ctypes.windll.kernel32.GetCurrentThreadId()
    if not u32.AttachThreadInput(own, thread, True):
        raise ctypes.WinError()
    before = (ctypes.c_ubyte * 256)()
    u32.GetKeyboardState(before)
    held = (ctypes.c_ubyte * 256)(*before)
    held[VK_MENU] = held[VK_LMENU] = 0x80
    u32.SetKeyboardState(held)
    u32.PostMessageW(window, WM_SYSKEYDOWN, VK_F4, F4 | ALT_IS_DOWN)
    time.sleep(0.15)
    u32.PostMessageW(window, WM_SYSKEYUP, VK_F4, F4 | ALT_IS_DOWN)
    time.sleep(0.05)
    u32.SetKeyboardState(before)
    u32.AttachThreadInput(own, thread, False)


if __name__ == "__main__":
    main(int(sys.argv[1]))
