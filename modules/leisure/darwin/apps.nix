{pkgs, ...}: {
  nixos = {};
  darwin = {};

  home.darwin = {
    home.packages = [pkgs.prismlauncher];
  };
}
