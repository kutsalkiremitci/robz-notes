# Contributing

Robz Notes is a small open source project. Bug reports, ideas and code are welcome, in English or Turkish.

## Reporting a bug

Use the [bug report form](https://github.com/kutsalkiremitci/robz-notes/issues/new/choose). For problems with hiding on
stream, the operating system version, the capture program and its capture method matter most. Never attach a screenshot
with real passwords.

Security problems do not belong in public issues: see [SECURITY.md](SECURITY.md).

## Setting up

You need [Rust](https://rustup.rs), Node.js 22+ and [Tauri's prerequisites](https://tauri.app/start/prerequisites/).

```sh
npm install
npx tauri dev
```

## Before a pull request

```sh
npm run build
cargo test --manifest-path src-tauri/Cargo.toml
```

On Linux you can also run the end-to-end tests; the commands are in the [README](README.md#development).

- One pull request, one topic. For a large change, open an issue first so we can agree on it.
- Branch names say what they are: `feature/…`, `fix/…`, `docs/…`. Commit messages are in English and in the imperative.
- The interface has two languages. The source text is Turkish and its English translation is in `src/en.ts`.
- Notes stay local. A feature that connects to the internet has to be optional and say so in the interface.
- If something leaks into a capture, that is a bug. Avoid anything that opens a separate system window, such as native
  tooltips and context menus.
- When the interface changes visibly, rebuild the images with `scripts/screenshots.mjs` and `scripts/render-banners.mjs`.

Contributions are published under the project's [MIT license](LICENSE).
