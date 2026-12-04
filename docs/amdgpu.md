# amdgpu on charon

charon's discrete Radeon is driven by `amdgpu`. Its kernel parameters are in
`hosts/charon/modules/kernel.nix`.

## Runtime power management is off

`amdgpu.runpm=0` keeps the card out of runtime suspend (BACO, "bus active,
chip off").

On 2026-12-04 the card failed to come back from BACO while the desktop was
idle. The kernel logged `Failed to exit BACO state!`, then
`PSP resume failed` and `amdgpu_device_ip_resume failed`, and a burst of
uncorrectable PCIe errors on the GPU's upstream switch. The card and its two
internal switch ports then dropped off the bus: `/dev/dri` was gone and the
root port reported no device present (`PresDet-` in `lspci -vv`).

Software could not bring it back. Waking the root port (`power/control` set to
`on`), a PCI rescan and disabling then re-enabling the link from the root port
(`LnkCtl` link disable bit) all left the slot empty. A warm reboot did not
bring it back either: the card stayed powered through it and was still
missing afterwards, root port included.

Suspending to RAM brought it back, remotely. In S3 the power supply turns its
main rails off, so the card loses power, and an RTC alarm wakes the machine
without anyone at it. After the resume a PCI rescan found the root port and
the card again, at a new bus number, and `amdgpu` initialised it normally:

```bash
sudo rtcwake -m mem -s 60
echo 1 | sudo tee /sys/bus/pci/rescan
```

The machine is on Wi-Fi only, so Wake-on-LAN is no fallback. Prefer S3 to
`rtcwake -m off`: whether the board wakes from S5 on an RTC alarm depends on
firmware settings, and if it does not the machine stays off.

While the card was gone, Vulkan programs fell back to lavapipe, the CPU
Vulkan driver, without an error. whisper.cpp kept reporting `vulkan` as its
device and ran at about 1.2 times real time on CPU instead of well under real
time on the GPU. The sign is `libvulkan_lvp.so` and no `libvulkan_radeon.so`
in `/proc/<pid>/maps` of the process. After the warm reboot the Intel iGPU
was the only GPU left, so Vulkan programs picked `libvulkan_intel.so` instead,
at about twice real time for whisper large-v3. `card0` driven by `i915`, with
no `amdgpu` card under `/sys/class/drm`, is the sign the Radeon is missing.

Once the Radeon came back the iGPU stayed enabled, as Vulkan device 0, and
whisper.cpp uses device 0. Its Vulkan context did not survive the suspend
(`ErrorDeviceLost`, then `ErrorInitializationFailed`), so the Radeon had to be
selected explicitly for the rest of that boot:

```bash
systemctl --user set-environment GGML_VK_VISIBLE_DEVICES=1
systemctl --user restart meeting-notes meeting-notes-worker
```

The setting lasts until the next login. The next cold boot sets the device
order again.

The cost of `runpm=0` is idle power: the card stays powered when nothing uses
it.

## Checking

```bash
cat /sys/module/amdgpu/parameters/runpm
ls /dev/dri
journalctl -k -b | grep -i -E 'BACO|PSP|amdgpu_device_ip_resume'
```

`runpm` reads `0` once the new generation is booted. The parameter only takes
effect at boot, so it needs a reboot after `nh os switch`.
