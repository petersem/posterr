# PS5 Now Playing for Posterr

An optional reader for Posterr 1.21.18 that shows the current PS5 game and returns to the normal carousel when PlayStation reports no active game. Plex playback takes priority by default. Add or select game artwork under **PS5 Games** after logging in to Posterr settings. Third-party artwork is not bundled.

## Try it locally

From this directory, run `docker compose up -d --build`. Open http://127.0.0.1:9876. Set a strong Posterr settings password, then follow [Connect your PlayStation account](psn-setup.md). The Compose example starts a separate Posterr instance with its own settings. It won’t migrate your existing installation.

The example binds to localhost. For a trusted private network, set `POSTERR_BIND_ADDRESS` to the host interface and `POSTERR_ORIGIN` to the exact scheme, hostname and port used to open Posterr. Do not expose the settings or enrollment flow to the public internet. The reader has no published port; only it mounts the private authorization volume. Posterr gets read-only views of sanitized game state and artwork.

The PlayStation integration uses unofficial endpoints and may break if Sony changes them. Authorization can grant more than game-status access even though the reader only uses it to look up presence. Don’t add a real token to a configuration file, Docker environment, or GitHub issue. Use the hidden terminal prompt instead.

## Development

Run `npm ci` and `npm test` with Node.js 22 or newer in this directory. The tests use synthetic account data and mocked PlayStation requests. The adapter checks the upstream version and source files and disables itself if the Posterr build is incompatible.
