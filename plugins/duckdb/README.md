# DuckDB

| | |
|---|---|
| Upstream | https://github.com/duckdb/duckdb |
| License | MIT |
| Required | no — used by the `duckdb` pipeline command |
| Version source | upstream release tag |
| Assets | `duckdb-<ver>-<platform>[.exe]` (raw binaries, no archives) |

## Things worth knowing

- **Pinned to 1.5.6 on purpose.** The catalog was briefly on 2.0.0 / 2.0.1 and
  was rolled back to 1.5.6 (2026-12-17). Upstream 2.0.x renamed the CLI assets
  from `duckdb_cli-*.zip` to `duckdb-cli-*.tar.gz`; 1.5.6 still uses the old
  underscore names and `.zip` archives, and the workflow extracts by extension.
- **`-version`, not `--version`.** The DuckDB CLI follows the SQLite shell
  convention; `versionArgs` in `plugin.json` records this so the app does not
  hardcode it (it used to be special-cased in Rust).
- **macOS ships one binary per architecture.** Upstream's v1.5.6 release offers
  `duckdb_cli-osx-arm64.zip` and `duckdb_cli-osx-amd64.zip` next to the
  universal zip. `macos-aarch64` and `macos-x86_64` point at the per-arch
  assets — smaller, and under Gitee's 100 MB release-attachment limit (the
  universal binary is ~117 MB and cannot be mirrored there).
- The version tag carries a `v` prefix upstream (`v1.5.6`) while the catalog's
  `version` does not (`1.5.6`) — the app compares semantically, but keep the
  convention so the UI reads naturally.

## Version output

`duckdb -version` prints `v1.5.6 (Variegata) 069cc9f9b5`, not a bare version.
The plugin line in Settings shows this raw string (the app only shells out for
display); the catalog `version` is what update checks compare.

## Size

~37-62 MB per platform (the extracted CLI, not the ~13-21 MB upstream zip),
the largest asset we redistribute. The app checks free space before downloading
and shows progress, because this is a visible wait on a slow connection.