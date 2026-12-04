{
  lib,
  buildNpmPackage,
  nodejs,
  makeWrapper,
}:
buildNpmPackage {
  pname = "tsdown";
  version = "0.23.8";

  src = lib.fileset.toSource {
    root = ./.;
    fileset = lib.fileset.unions [
      ./package.json
      ./package-lock.json
    ];
  };

  inherit nodejs;

  npmDepsHash = "sha256-ZgdF7JSha86pgTelKAhAoppGhyM2uBQKLlTJWEm+xCo=";
  dontNpmBuild = true;

  nativeBuildInputs = [makeWrapper];

  postInstall = ''
    makeWrapper ${lib.getExe nodejs} $out/bin/tsdown \
      --add-flags $out/lib/node_modules/tsdown-toolchain/node_modules/tsdown/dist/run.mjs
  '';

  meta = {
    description = "TypeScript library bundler powered by Rolldown";
    homepage = "https://tsdown.dev";
    license = lib.licenses.mit;
    mainProgram = "tsdown";
    platforms = ["aarch64-darwin" "x86_64-linux" "aarch64-linux"];
  };
}
