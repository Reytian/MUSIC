# Pinball composer for the M5Stack Cardputer

Build with PlatformIO:

```bash
pio run
```

The firmware image is written to `~/.cache/pio-build/pinball-cardputer/cardputer/firmware.bin`.

## Flashing

If the Cardputer runs a multi-app launcher, do **not** use `pio run -t upload`. It writes the bootloader and the partition table along with the app, which wipes the launcher and every other app.

Write the app image into its own app partition instead. On the device this was tested on, that partition is the `gamebo` slot at `0x170000`:

```bash
esptool --port /dev/cu.usbmodem1101 write-flash 0x170000 ~/.cache/pio-build/pinball-cardputer/cardputer/firmware.bin
```

You can read the partition table first and pick a slot that fits. The app is about 620 KB. Take a full backup before writing anything:

```bash
esptool --port /dev/cu.usbmodem1101 read-flash 0 0x800000 backup-8MB.bin
```

Use `pio run -t upload` only on a Cardputer that runs nothing else.

## Controls

Hold the Cardputer upright with Q at the top.

- `.` and `;`: left and right flipper
- `[`: launch (hold to charge)
- `ESC`: pause
- `1`: record to SD
- `ENTER`: play your song
- `M`: mute
- `R`: flip the screen
