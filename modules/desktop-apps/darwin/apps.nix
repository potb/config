{pkgs, ...}: {
  nixos = {};
  darwin = {};

  home.darwin = {
    home.packages = [pkgs.vlc-bin pkgs.audacity];
  };
}
