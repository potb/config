{
  lib,
  stdenv,
  stdenvNoCC,
  fetchurl,
  nodejs,
  cacert,
  makeWrapper,
  autoPatchelfHook,
  git,
}: let
  version = "0.9.34";
  iiiVersion = "0.25.1";

  src = fetchurl {
    url = "https://registry.npmjs.org/@agentmemory/agentmemory/-/agentmemory-${version}.tgz";
    hash = "sha256-wfcfpIaRNYcwf+AnGqaklqidnZv/HCaB9GcgcSydgn0=";
  };

  target =
    {
      x86_64-linux = {
        engine = "x86_64-unknown-linux-gnu";
        engineHash = "sha256-D0hvD7F1AT/evUgnNSKKR95f1QFNN1qXIMtPlYNBIIo=";
        worker = "x86_64-unknown-linux-gnu";
        stateHash = "sha256-3L4tv1GAm+RVNhQhYl/D8HmVxexhA+jeQr9BgwtR5h0=";
        httpHash = "sha256-95WfkDkjOCUemgh7K8AE2aUyBOx7COnZE/jinw77RWk=";
        nodeModulesHash = "sha256-1t5Xg3GN+FN0u6t3y/b6aP8kOTtT04Kkbv/Lf54PjZM=";
      };
      aarch64-linux = {
        engine = "aarch64-unknown-linux-gnu";
        engineHash = "sha256-WTjG0vJd+OMBwFjvC8/J+FiEDIt30+/x+hvIP2e9E2w=";
        worker = "aarch64-unknown-linux-gnu";
        stateHash = "sha256-ETJ65c7QQTmzKK+5csPGdiVAFDMAxIBS7sq2Fa4o8dM=";
        httpHash = "sha256-tu8tzmUuOlYYta1wm8v1IZ8Q9ilwx2cB5ZK7lu3t2sQ=";
        nodeModulesHash = "sha256-1t5Xg3GN+FN0u6t3y/b6aP8kOTtT04Kkbv/Lf54PjZM=";
      };
      aarch64-darwin = {
        engine = "aarch64-apple-darwin";
        engineHash = "sha256-9+/4A1QENqSWSVgEirwAg+Y49TtQDXN4GfYpE8Jw8UE=";
        worker = "aarch64-apple-darwin";
        stateHash = "sha256-KEox6pMXaZY7eUhKjrTDmKNqanCfTOI7AShpnTgOjB0=";
        httpHash = "sha256-iUjnX3GcOqfbD6LRzBWo4eey9yPR0JQLLUBtZIUsAIk=";
        nodeModulesHash = "sha256-y3cUe6qB66eFFKJvmaDIN+cQ1wr0Fww+mdHZlDkPo+Y=";
      };
    }
    .${
      stdenv.hostPlatform.system
    }
      or (throw "agentmemory: unsupported system ${stdenv.hostPlatform.system}");

  engine = let
    src = fetchurl {
      url = "https://github.com/iii-hq/iii/releases/download/iii/v${iiiVersion}/iii-${target.engine}.tar.gz";
      hash = target.engineHash;
    };
  in
    stdenv.mkDerivation {
      pname = "iii-engine";
      inherit version src;

      nativeBuildInputs = lib.optionals stdenv.hostPlatform.isLinux [autoPatchelfHook];
      buildInputs = lib.optionals stdenv.hostPlatform.isLinux [stdenv.cc.cc.lib];

      dontConfigure = true;
      dontBuild = true;
      dontFixup = true;
      dontUnpack = true;

      installPhase = ''
        runHook preInstall
        tar -xzf ${src} -C .
        mkdir -p $out/bin
        cp iii $out/bin/iii
        chmod 755 $out/bin/iii
        runHook postInstall
      '';

      meta = {
        description = "iii process communication engine";
        homepage = "https://github.com/iii-hq/iii";
        license = lib.licenses.asl20;
        sourceProvenance = [lib.sourceTypes.binaryNativeCode];
        platforms = ["x86_64-linux" "aarch64-linux" "aarch64-darwin"];
        mainProgram = "iii";
      };
    };

  worker = let
    mkVariant = name: release: hash: let
      src = fetchurl {
        url = "https://api.workers.iii.dev/download/${name}/${release}/${target.worker}";
        inherit hash;
      };
    in
      stdenv.mkDerivation {
        pname = "iii-worker-${name}";
        inherit version src;

        nativeBuildInputs = lib.optionals stdenv.hostPlatform.isLinux [autoPatchelfHook];
        buildInputs = lib.optionals stdenv.hostPlatform.isLinux [stdenv.cc.cc.lib];

        dontConfigure = true;
        dontBuild = true;
        dontFixup = true;
        dontUnpack = true;

        installPhase = ''
          runHook preInstall
          tar -xzf ${src} -C .
          mkdir -p $out/bin
          cp ${name} $out/bin/${name}
          chmod 755 $out/bin/${name}
          runHook postInstall
        '';

        meta = {
          description = "iii ${name} worker";
          homepage = "https://github.com/iii-hq/iii";
          license = lib.licenses.asl20;
          sourceProvenance = [lib.sourceTypes.binaryNativeCode];
          platforms = ["x86_64-linux" "aarch64-linux" "aarch64-darwin"];
        };
      };
  in {
    state = mkVariant "state" "0.22.22" target.stateHash;
    http = mkVariant "http" "0.22.8" target.httpHash;
  };

  workers = stdenvNoCC.mkDerivation {
    pname = "iii-workers";
    inherit version;
    dontUnpack = true;
    dontBuild = true;
    installPhase = ''
      runHook preInstall
      mkdir -p $out/bin
      ln -s ${worker.state}/bin/state $out/bin/state
      ln -s ${worker.http}/bin/http $out/bin/http
      runHook postInstall
    '';
  };

  nodeModules = stdenvNoCC.mkDerivation {
    pname = "agentmemory-node-modules";
    inherit version src;

    sourceRoot = "package";
    nativeBuildInputs = [nodejs cacert];

    dontFixup = true;

    buildPhase = ''
      runHook preBuild
      export HOME=$TMPDIR
      npm install --omit=dev --omit=optional --no-audit --no-fund --ignore-scripts --loglevel=error
      runHook postBuild
    '';

    installPhase = ''
      runHook preInstall
      mkdir -p $out
      cp -a node_modules $out/node_modules
      runHook postInstall
    '';

    outputHashMode = "recursive";
    outputHash = target.nodeModulesHash;

    meta = {
      description = "Node dependencies of agentmemory";
      license = lib.licenses.asl20;
      sourceProvenance = [lib.sourceTypes.binaryNativeCode];
    };
  };
in
  stdenvNoCC.mkDerivation {
    pname = "agentmemory";
    inherit version src;

    sourceRoot = "package";

    nativeBuildInputs = [makeWrapper];

    dontBuild = true;

    installPhase = ''
      runHook preInstall

      mkdir -p $out/lib/node_modules/@agentmemory $out/bin
      cp -r . $out/lib/node_modules/@agentmemory/agentmemory

      root=$out/lib/node_modules/@agentmemory/agentmemory
      for file in $root/dist/*.mjs $root/plugin/scripts/*.mjs; do
        substituteInPlace "$file" \
          --replace-quiet 'execFileSync("git",' 'execFileSync("${git}/bin/git",' \
          --replace-quiet 'execSync("git ' 'execSync("${git}/bin/git '
      done
      if grep -l 'execFileSync("git",\|execSync("git ' $root/dist/*.mjs $root/plugin/scripts/*.mjs; then
        echo "agentmemory: a bare git call is left" >&2
        exit 1
      fi

      ln -s ${nodeModules}/node_modules $out/lib/node_modules/@agentmemory/agentmemory/node_modules

      makeWrapper ${nodejs}/bin/node $out/bin/agentmemory \
        --add-flags $out/lib/node_modules/@agentmemory/agentmemory/dist/cli.mjs \
        --prefix PATH : ${lib.makeBinPath [nodejs engine]} \
        --set-default AGENTMEMORY_WORKER_BIN_DIR ${workers}/bin

      runHook postInstall
    '';

    passthru = {
      inherit engine workers;
      plugin = "${placeholder "out"}/lib/node_modules/@agentmemory/agentmemory/plugin";
    };

    meta = {
      description = "Persistent memory for AI coding agents";
      homepage = "https://github.com/rohitg00/agentmemory";
      license = lib.licenses.asl20;
      sourceProvenance = [lib.sourceTypes.binaryNativeCode];
      platforms = ["x86_64-linux" "aarch64-linux" "aarch64-darwin"];
      mainProgram = "agentmemory";
    };
  }
