{ lib, stdenvNoCC, makeWrapper, nodejs_22 }:

let
  root = ../.;
in
stdenvNoCC.mkDerivation {
  pname = "strudel-cave";
  version = (lib.importJSON ../package.json).version;

  src = lib.fileset.toSource {
    inherit root;
    fileset = lib.fileset.unions [
      (root + "/package.json")
      (root + "/serve.mjs")
      (root + "/src")
      (root + "/LICENSE")
      (root + "/README.md")
      (root + "/test")
    ];
  };

  nativeBuildInputs = [ makeWrapper ];
  nativeCheckInputs = [ nodejs_22 ];

  dontBuild = true;
  doCheck = true;

  checkPhase = ''
    runHook preCheck
    node --test "test/*.test.mjs"
    runHook postCheck
  '';

  installPhase = ''
    runHook preInstall
    mkdir -p $out/share/strudel-cave $out/bin
    cp -r package.json serve.mjs src LICENSE README.md $out/share/strudel-cave/
    makeWrapper ${nodejs_22}/bin/node $out/bin/strudel-cave \
      --add-flags $out/share/strudel-cave/serve.mjs
    runHook postInstall
  '';

  meta = {
    description = "Procedural 2D caves and ray-traced reverb profiles for Strudel";
    homepage = "https://github.com/olivecasazza/strudel-cave";
    license = lib.licenses.mit;
    mainProgram = "strudel-cave";
  };
}
