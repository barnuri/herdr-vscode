# herdr-vscode-running

A Running view for Herdr: every terminal and agent, grouped by the folder it works in (its git repo root, or its folder), like the herdr-folders sidebar.

![herdr-vscode-running](preview.png)

## What you see

One row per folder: chevron, the folder's vscode-icons icon, its name (accent when the focused pane is in it), its branch, a status dot for the most urgent agent (blocked > working > done > idle), the count of agents and terminals, and `+` (new terminal there) and `×` (close all, asks first) buttons.

Under it, one row per terminal: a status dot (`working`, `blocked`, `done`, `idle` theme colours; `dim` for a plain shell), the program icon, and the terminal title (or program name). Herdr panes and live `hc` terminals without panes are both included. Matching terminal addresses are shown once, with the pane row taking precedence. The focused pane has the `selected` background.

## How it behaves

Click a folder to fold or unfold it (remembered per copy). Click a pane to show its space and tab and focus it. Click a terminal without a pane to open a new Herdr pane running `hc attach <address>`. Right-click a pane to close it, after a confirm dialog; attach-only rows offer attach instead of close. The list follows Herdr's live data and paced `hc ls --json` polling. Repo roots are looked up once per folder with `git rev-parse` and rechecked every 2 s for new folders. Probe notifications fire only when git, activity, job, or terminal data changes.

## Built from

`mods/herdr-vscode-running` (`main.js`, `running-core.js`, `running-probe.js`, `running-menu.js`). In the herdr-vscode layout it is the `running` child of the `sidebar-views` stack, opened from the activity bar (play icon, `⌘⇧R`). Uses `panes()`, `spaces()`, `run("space.select" | "tab.select" | "pane.focus" | "tab.new" | "terminal.open")`, runs `git`, polls `hc ls --json`, and runs `herdr-app do pane.close`.

## Watch out

Needs `herdr-vscode-icons` next to it. Mod panes and finished `hc` terminals are left out. Folders on another machine resolve their repo root on that machine. A terminal shown only through `hc` cannot be closed from this view.

## Done when

Every live terminal shows once, under its repo; an agent's dot changes colour with its `hc` or pane status; clicking a pane row focuses it; clicking an attach-only row opens `hc attach` in a new Herdr pane; closing pane terminals asks first.
