{...}: {
  home = {pkgs, ...}: let
    vercel = pkgs.buildNpmPackage {
      pname = "vercel";
      version = "65.8.0";
      src = ./vercel;
      npmDepsHash = "sha256-lFY9qnaR71OyXpSES67+JyC87n37Rk6pdcCWZEY1CTs=";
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
