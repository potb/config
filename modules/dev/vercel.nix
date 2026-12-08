{...}: {
  home = {pkgs, ...}: let
    vercel = pkgs.buildNpmPackage {
      pname = "vercel";
      version = "68.9.0";
      src = ./vercel;
      npmDepsHash = "sha256-18rAPaKsWiP6Z01EM8ZODujCMYf9j0D5kK9XPQarojA=";
      npmFlags = ["--ignore-scripts"];
      dontNpmBuild = true;
      postInstall = ''
        mkdir -p $out/bin
        chmod +x $out/lib/node_modules/vercel-cli/node_modules/vercel/dist/vc.js
        for name in vercel vc; do
          ln -s ../lib/node_modules/vercel-cli/node_modules/vercel/dist/vc.js $out/bin/$name
        done
      '';
      meta.mainProgram = "vercel";
    };
  in {
    home.packages = [vercel];
  };
}
