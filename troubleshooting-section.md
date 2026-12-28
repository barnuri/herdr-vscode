## Troubleshooting

- **Check logs.** Look at `~/Library/Logs/herdr-vscode/herdr-vscode.log` and `~/Library/Logs/herdr-vscode/herdr-vscode-error.log` for errors.
- **Verify install.** Run `npm test`, then `herdr-app check mods/<mod>/` for changed mods, `./sync.sh`, and confirm `herdr-app status` reports `errors: []`.
- **Reset workspace.** If Explorer shows stale data, run `scripts/app-workspace.sh verify` and use `scripts/app-space.sh close` to reset.

## Credits and licences
