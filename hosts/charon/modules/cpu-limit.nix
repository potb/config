{pkgs, ...}: let
  maxFrequencyKhz = 5000000;
  packagePowerMicrowatts = 180000000;
in {
  boot.kernelModules = ["intel_rapl_msr"];

  systemd.services.cpu-limit = {
    description = "Cap CPU frequency and package power";
    wantedBy = ["multi-user.target"];
    after = ["systemd-modules-load.service"];
    serviceConfig = {
      Type = "oneshot";
      RemainAfterExit = true;
      ExecStart = pkgs.writeShellScript "cpu-limit" ''
        set -eu
        for policy in /sys/devices/system/cpu/cpu*/cpufreq; do
          echo ${toString maxFrequencyKhz} > "$policy/scaling_max_freq"
        done
        for constraint in 0 1; do
          echo ${toString packagePowerMicrowatts} > "/sys/class/powercap/intel-rapl:0/constraint_''${constraint}_power_limit_uw"
        done
      '';
    };
  };
}
