# T5 live terminal check rerun (TS7)

## Verdict: partial

The panel now stays rendered after **New Terminal**, and the isolated web terminal behaved as a real PTY-backed terminal on `t29s`. Echo, Tab completion, history, Ctrl+C, Vim alternate-screen restore, live resize, and PNG upload all passed. The mobile terminal-key controls rendered at 390x844, but the Explorer overlay intercepted physical pointer clicks, so touch operation is not proven.

## Environment

- Temp server: `node web/server/server.js --port 3397 --no-token`; initial HTTP status `200`.
- Browser: `playwright-cli -s=TS7`; page title `herdr-vscode web`.
- Created terminal: `t29s`, agent `zsh`, cwd `/Users/barnu/sandbox/private/herdr-vscode`.
- No existing terminal was selected or used. The only terminal created by this run was `t29s`.
- Browser console: `0` errors and `0` warnings.

## Evidence

| Check | Screenshot | Observed result |
| --- | --- | --- |
| Initial page | `00-initial.png` | The web shell loads on 3397 with the Terminal panel visible and existing terminal tabs. |
| New Terminal | `01-new-terminal.png` | The panel remains rendered with a prompt; `t29s` is selected. This rerun does not reproduce the earlier null `.panel-actions` crash. |
| Echo | `02-echo-hi.png` | `echo hi` prints `hi`, followed by a new prompt. |
| Completion | `03-tab-complete.png` | Typing `ech` and pressing Tab completes the command line to `echo`. |
| History | `04-arrow-up.png` | Arrow Up recalls the previous `echo hi` command. |
| Interrupt | `05-ctrl-c.png` | `sleep 30` is interrupted; the screen shows `^C` and returns to a prompt. |
| Alternate screen | `06-vim-alt-screen.png` | `vim -u NONE` draws Vim's full-screen editing interface. |
| Alternate-screen restore | `07-vim-restored.png` | `:q!` exits Vim and restores the prior shell history and prompt. |
| Resize before | `08-stty-before.png` | `stty size` reports `25 112`. |
| Resize after | `09-stty-after.png` | After dragging the panel separator upward by 120 px, `stty size` reports `36 112`; rows increased from 25 to 36. |
| Mobile keys visible | `10-mobile-keybar.png` | At 390x844, the `Terminal keys` toolbar renders Esc, Tab, arrows, Ctrl, Home, End, Paste, Photo and Camera. |
| Mobile key handlers | `11-mobile-keys.png` | Esc, Tab, Up and Right handlers are invoked through DOM clicks. The same shell receives the bytes and returns to a prompt after Ctrl+C. Physical clicks are intercepted by the overlaid Explorer tree. |
| PNG upload | `12-upload-path.png` | Uploading `preview.png` pastes `/Users/barnu/.local/state/herdr-core/default/files/t29s/upload-1796564535152.png` at the prompt. |

All screenshots are in `/Users/barnu/.harness-orch/runs/herdr-qa-fixes/out/TS7/`.

## New issue: mobile key bar is covered

At viewport `390x844`, the Explorer sidebar remains over the terminal-key toolbar. A Playwright physical click on `Tab` timed out because a `.tree-row` inside `#sidebar` intercepted the pointer event. Programmatic DOM clicks reached the handlers, so key byte generation and delivery work, but physical touch interaction is not usable in this layout state. No product source was edited by this QA node.

## Cleanup

- `playwright-cli -s=TS7` was closed.
- `t29s` was killed with `hc kill t29s` and removed with `hc rm t29s`.
- Final `hc ls --json` contained only the pre-existing `t1qh`, `t28y`, `t29b`, and `t29r` terminals; `t29s` was absent.
- Server PID `84109` was terminated; the server command exited `143 (SIGTERM)`, and a later request to port 3397 failed to connect.
- The unrelated pre-existing `skills/herdr-qa/` working-tree changes were left untouched.
