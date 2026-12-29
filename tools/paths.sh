# Sourced by the release builds: folder names of the builder's computer stay out of the program.
export RUSTFLAGS="--remap-path-prefix=$HOME/.cargo/registry/src=crates --remap-path-prefix=$HOME/.rustup=rust --remap-path-prefix=$PWD=appano ${RUSTFLAGS:-}"
