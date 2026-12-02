{pkgs, ...}: {
  systemd.tmpfiles.rules = [
    "L+ /usr/share/fonts - - - - ${pkgs.liberation_ttf}/share/fonts"
  ];
}
