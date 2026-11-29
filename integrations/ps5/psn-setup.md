# Connect your PlayStation account

1. Open [PlayStation](https://www.playstation.com/) and sign in to the account you use on your PS5.
2. In a new tab **in the same browser profile**, open [Sony’s connection page](https://ca.account.sony.com/api/v1/ssocookie). The page should show a small JSON object. Copy only the value next to `npsso`, without the quotes. If the page shows an error or an empty value, confirm you're signed in to the right account in that browser profile. If needed, sign in again in a fresh browser profile and open both pages there.
3. On your Posterr host, run this from `integrations/ps5` in a trusted interactive terminal:

   ```sh
   docker compose exec -e PS5_ENROLL_APPROVED=yes reader node bridge/enroll-terminal.mjs
   ```

   Wait for the hidden prompt **Sony connection value:** before pasting the value and pressing Enter. Nothing appearing while you paste is expected. Don’t paste at the shell prompt, put the secret on the command line, or include it in an issue, log, screenshot, or chat. When connecting to a remote host, use a trusted interactive SSH session; stop on a host key warning. Don't use a browser-based NAS terminal if it drops the paste. If paste behaves oddly, run `docker compose exec reader node bridge/test-input-terminal.mjs`, follow its dummy-input instructions, and confirm it prints `DUMMY_PASTE_PASS` before retrying enrollment.
4. Once you see `Connected. Refresh token saved privately.`, launch a game while signed in to the same PSN account and keep it running. After the reader’s next poll, look for the current title in Posterr. If it remains idle, confirm the PS5 is online, not appearing offline, and that a game is running rather than the console being in rest mode. Detection and artwork are separate; a correct title with no poster can still mean the account connection worked.
5. If the reader reports authentication failed or reconnect required, recopy a current value from Sony and rerun enrollment. Report only which step failed and the redacted error, never the token.

Treat NPSSO and derived access/refresh tokens like passwords. Their permissions may be broader than game status. This is an unofficial integration and Sony changes may break it. Use one fake, obviously non-secret example in all docs.

For background on the sign-in flow, see [the community PSN API documentation](https://github.com/achievements-app/psn-api/blob/main/README.md).
