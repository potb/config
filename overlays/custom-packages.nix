{inputs, ...}: final: _prev: let
  rocmPkgs = import inputs.nixpkgs-rocm {
    localSystem = final.stdenv.hostPlatform.system;
    config = {inherit (final.config) allowUnfree;};
  };
  kernelPkgs = import inputs.nixpkgs-kernel {
    localSystem = final.stdenv.hostPlatform.system;
    config = {inherit (final.config) allowUnfree;};
  };
in {
  linuxPackages_amdgpu = kernelPkgs.linuxKernel.packages.linux_7_3;
  qwertyFr = final.callPackage ../pkgs/qwerty-fr/package.nix {
    src = inputs.qwerty-fr;
  };
  tsm-app = final.callPackage ../pkgs/tsm-app/package.nix {
    src = inputs.tsm-app;
    version = "1.1.15";
  };
  computer-use-linux = final.callPackage ../pkgs/computer-use-linux/package.nix {
    src = inputs.computer-use-linux;
  };
  screenpipe = final.callPackage ../pkgs/screenpipe/package.nix {
    npmLatestManifest =
      if final.stdenv.hostPlatform.system == "aarch64-darwin"
      then inputs.screenpipe-cli-darwin
      else inputs.screenpipe-cli;
  };
  meeting-notes = final.callPackage ../pkgs/meeting-notes/package.nix {};
  ocrwrap = final.callPackage ../pkgs/ocrwrap/package.nix {};
  rapidocr-rocm = rocmPkgs.callPackage ../pkgs/rapidocr-rocm/package.nix {};
  inherit (rocmPkgs) ollama-rocm;
  whisper-models = final.callPackage ../pkgs/whisper-models/models.nix {};
  meeting-notes-models = final.whisper-models;
  rakazo = final.callPackage ../pkgs/rakazo/package.nix {};
  screenpipe-url = final.callPackage ../pkgs/screenpipe-url/package.nix {};
  inherit (inputs.llm-agents.packages.${final.stdenv.hostPlatform.system}) herdr-core;
  tsdown = final.callPackage ../pkgs/tsdown/package.nix {};
  effect-gpui = final.callPackage ../pkgs/effect-gpui/package.nix {
    effect = inputs.effect;
  };
  herdr-app = final.callPackage ../pkgs/herdr-app/package.nix {
    inherit (inputs.llm-agents.packages.${final.stdenv.hostPlatform.system}) herdr-app;
  };
}
