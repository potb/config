# Cooling (charon)

`hosts/charon/modules/coolercontrol.nix` generates the CoolerControl
configuration for the CPU water cooler and the case fans.

- **Pump:** fixed speed. A curve on the coolant temperature slowed the pump
  while the CPU was at 100 C, because the coolant itself stayed near 35 C.
- **Radiator fans:** follow the coolant temperature, which rises slowly, so
  they do not react to every CPU spike.
- **Case fans:** follow the coolant temperature on a quieter curve. They renew
  the air in the case and matter little for the CPU.

The daemon only accepts device settings and temperature sources written as
inline tables, which `pkgs.formats.toml` does not produce, so the module renders
the file itself. `coolercontrold check` validates `/etc/coolercontrol`.

The generated file is installed to `/etc/coolercontrol/config.toml` each time
`coolercontrold` starts. A change made in the CoolerControl app therefore lasts
until the next restart of the service. To keep it, write it in the module.

## CPU limit

`hosts/charon/modules/cpu-limit.nix` caps the cores at 5 GHz and the package at
180 W at each boot, both for the long and the short power limit. Without it the
CPU stays at 100 C under a long parallel load. The efficiency cores already top
out lower and keep their own maximum.

`sudo systemctl restart cpu-limit` applies it again if something changed the
values. To go back to the firmware limits, remove the module and reboot.

```bash
cat /sys/devices/system/cpu/cpu0/cpufreq/scaling_max_freq
cat /sys/class/powercap/intel-rapl:0/constraint_*_power_limit_uw
```
