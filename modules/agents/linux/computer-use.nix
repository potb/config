{pkgs, ...}: {
  nixos = {
    programs.ydotool.enable = true;
    hardware.uinput.enable = true;
    services.gnome.at-spi2-core.enable = true;
    users.users.potb.extraGroups = ["ydotool" "uinput"];

    systemd.user.services.a11y-enable = {
      description = "Turn on AT-SPI so Chromium, Electron and Qt apps join the accessibility bus";
      wantedBy = ["graphical-session.target"];
      after = ["graphical-session.target" "at-spi-dbus-bus.service"];
      wants = ["at-spi-dbus-bus.service"];
      partOf = ["graphical-session.target"];
      serviceConfig = {
        Type = "oneshot";
        RemainAfterExit = true;
        ExecStart = "${pkgs.systemd}/bin/busctl --user set-property org.a11y.Bus /org/a11y/bus org.a11y.Status IsEnabled b true";
      };
    };
  };

  darwin = {};

  home = {
    home.packages = [pkgs.computer-use-linux pkgs.wtype];

    dconf.settings."org/gnome/desktop/interface".toolkit-accessibility = true;
  };
}
