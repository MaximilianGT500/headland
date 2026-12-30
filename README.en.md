<div align="center">
  <a href="https://lunoxia-studio.de/headland/"><img src="docs/bilder/en/banner.webp" alt="Is the server running? Yes, with Emi, Mia and Lea. Below it the map of a Minecraft world with the three players." width="100%"></a>
  <h1>Headland</h1>
  <p>Manage Minecraft servers in Docker</p>

[![Checks](https://img.shields.io/github/actions/workflow/status/MaximilianGT500/headland/ci.yml?branch=main&label=Checks&style=flat-square&labelColor=000000&color=404040)](https://github.com/MaximilianGT500/headland/actions/workflows/ci.yml)
[![Version](https://img.shields.io/github/package-json/v/MaximilianGT500/headland?label=Version&style=flat-square&labelColor=000000&color=404040)](CHANGELOG.md)
[![Docker image](https://img.shields.io/badge/Docker-ghcr.io-404040?style=flat-square&logo=docker&logoColor=white&labelColor=000000)](https://github.com/MaximilianGT500/headland/pkgs/container/headland)
[![License](https://img.shields.io/github/license/MaximilianGT500/headland?label=License&style=flat-square&labelColor=000000&color=404040)](LICENSE)

<a href="https://lunoxia-studio.de/headland/">Website</a> &emsp; <a href="https://lunoxia-studio.de/headland/demo/?lang=en">Demo</a> &emsp; <a href="#installation">Installation</a> &emsp; <a href="docs/en/servers.md">What&nbsp;it&nbsp;does</a> &emsp; <a href="CHANGELOG.md">Changelog</a> &emsp; <a href="README.md">Deutsch</a>

</div>

Headland manages Minecraft servers in the browser. You pick a modpack or a version, Headland does the rest: it downloads what is needed, takes the right Java and starts the server in its own Docker container. If it crashes, Headland tells you why and starts it again. Everything lives in ordinary folders on your machine.

<img src="docs/bilder/en/overview.webp" alt="Overview: four servers are running, four players are online, below it the list of all servers" width="100%">

## What Headland can do

<img src="docs/bilder/en/themes.webp" alt="Six themes: Nether with lava, The End with floating islands, Neon night with sun and grid, Block world at night, Sketchbook on squared paper and Cherry orchard with petals" width="100%">

26 themes, many with their own shape, font and moving background. Or you mix your own.

<table>
  <tr>
    <td width="50%"><img src="docs/bilder/en/modpacks.webp" alt="Catalogue of modpacks, each with a picture, a description and its downloads"></td>
    <td width="50%"><img src="docs/bilder/en/map.webp" alt="Map of a world in 3D in the evening, lights glow in the village and at the quarry, below it the slider for the time of day"></td>
  </tr>
  <tr>
    <td>Pick a modpack, Headland sets up the rest</td>
    <td>The world in 3D, by day and by night</td>
  </tr>
  <tr>
    <td><img src="docs/bilder/en/whitelist.webp" alt="Whitelist: people at the door at the top with buttons to let them in, below them the list with the day somebody drops off by themselves"></td>
    <td><img src="docs/bilder/en/key.webp" alt="A key for the whitelist as a QR code and link, behind it the list of all keys"></td>
  </tr>
  <tr>
    <td>Who plays, who is at the door and who has been away for too long</td>
    <td>One link is enough, and your friends are on the whitelist</td>
  </tr>
  <tr>
    <td><img src="docs/bilder/en/inventory.webp" alt="Inventory of a player with pictures, amounts and durability, next to it the enchantments of a sword"></td>
    <td><img src="docs/bilder/en/bell.webp" alt="News: somebody wants to join in, somebody is at the door, below it updates and a crash"></td>
  </tr>
  <tr>
    <td>Inventories with pictures, our own drawings here, the real ones from Minecraft on your server</td>
    <td>Learn what is happening and answer right away</td>
  </tr>
  <tr>
    <td><img src="docs/bilder/en/time-travel.webp" alt="Map from above, on the left the world of 19 December, on the right today with the new houses, below it a slider with all backups"></td>
    <td><img src="docs/bilder/en/game-master.webp" alt="A kit with a stone sword, a pickaxe, bread and torches that players fetch in the chat"></td>
  </tr>
  <tr>
    <td>Travel through the backups and compare then with now</td>
    <td>Kits, effects and leaderboards without a single command</td>
  </tr>
  <tr>
    <td><img src="docs/bilder/en/public-page.webp" alt="Public page of a server with its address, who is playing and the standings of a fishing contest"></td>
    <td><img src="docs/bilder/en/mods.webp" alt="List of mods, above it the note that one update was left out because the server does not start with it"></td>
  </tr>
  <tr>
    <td>A page for your players, with events and requests for the whitelist</td>
    <td>Test updates in a copy first and find the mod to blame</td>
  </tr>
  <tr>
    <td><img src="docs/bilder/en/contests.webp" alt="A fishing contest with 16 minutes left, Lea is ahead of Emi and Mia, below it the next contest that is planned"></td>
    <td><img src="docs/bilder/en/form.webp" alt="The config.yml of a plugin as a form, with number fields and the explanations from the file"></td>
  </tr>
  <tr>
    <td>Contests with live standings in the game and prizes at the end</td>
    <td>Set up plugins and mods in a form instead of YAML</td>
  </tr>
  <tr>
    <td><img src="docs/bilder/en/discord.webp" alt="The Discord bot is connected to a server, below it all commands and who may use them"></td>
    <td><img src="docs/bilder/en/join.webp" alt="Public page of a server with mods: address, modpack with its version and the voice chat"></td>
  </tr>
  <tr>
    <td>A Discord bot of your own with chat in both directions and commands for your roles</td>
    <td>Address, modpack and voice chat, everything new players need on one page</td>
  </tr>
  <tr>
    <td><img src="docs/bilder/en/chat.webp" alt="An announcement with a colour gradient, next to it a preview of how it stands large in the middle of the game"></td>
    <td><img src="docs/bilder/en/review.webp" alt="You played 183 hours here in 2026, below it people, visits, the busiest day and hours per month"></td>
  </tr>
  <tr>
    <td>Design announcements, join the chat and run polls</td>
    <td>Look back on the year, with an image to share</td>
  </tr>
  <tr>
    <td><img src="docs/bilder/en/performance.webp" alt="Table of plugins and parts of the game with the time they need"></td>
    <td><img src="docs/bilder/en/backups.webp" alt="Five backups that together need 87 percent less space than separate copies"></td>
  </tr>
  <tr>
    <td>See what slows the server down</td>
    <td>Backups that only store what has changed</td>
  </tr>
  <tr>
    <td><img src="docs/bilder/en/ai.webp" alt="Console with an error, next to it the AI names the cause and suggests an update"></td>
    <td><img src="docs/bilder/en/nodes.webp" alt="Dialog with the command that sets up another machine as a node"></td>
  </tr>
  <tr>
    <td>Ask the AI what a message means and have it fixed</td>
    <td>Connect more machines with one command</td>
  </tr>
  <tr>
    <td><img src="docs/bilder/en/administration.webp" alt="Administration: what needs you, below it figures for servers, players and people"></td>
    <td><img src="docs/bilder/en/appearance.webp" alt="Dialog for a custom theme with colours, shape, font and background, next to it the preview"></td>
  </tr>
  <tr>
    <td>Know what needs you, on all machines</td>
    <td>Your own brand, custom themes and five sign-in designs</td>
  </tr>
</table>

- **Servers:** Paper, Purpur, Folia, Vanilla, Fabric, Quilt, NeoForge, Forge, Velocity or your own `.jar`. Each runs in its own container with a fixed limit for memory and CPU.
- **Modpacks:** From the catalogues of Modrinth and CurseForge or from a file. Updates keep what you changed yourself.
- **Mods and plugins:** Search, install with dependencies, update and switch off. If you like, updates run in a copy of the server first. If it does not start, Headland finds the mod that is to blame. You change their settings in a form, and the voice chat is set up with one click. Plus data packs, resource packs and Bedrock players through Geyser.
- **Map:** In 3D and from above, by day and night, with places, biomes and the world border. Travel through the backups, compare then with now, turn it into a video and find the nearest village.
- **Worlds:** New worlds, import and export, game rules, reset the Nether and the End. Delete unused chunks or bring back a section from a backup.
- **Whitelist:** A link or QR code puts friends straight on it, forever or for a weekend. Whoever stays away too long drops off by themselves and comes back without asking. Plus places with a waiting list, a play time per day, invitations between players and the people who are at the door right now.
- **Players:** Operators and bans, on all servers at once if you like. Inventory with pictures, where on the server each item is, statistics, visits and rankings, plus an earlier state from a backup, rewards for playtime, advancements, timed bans, a record for each person and when it is busiest.
- **Game master:** Items, effects, weather and time of day without commands, kits to fetch in the chat and leaderboards on the scoreboard. Contests in 14 disciplines, with standings in the game and prizes.
- **Meeting point:** Events with reminders in the game, a public page for each server with map, calendar and the matching modpack, and requests for the whitelist.
- **Discord:** A bot of your own that carries the chat in both directions, always shows who is playing and starts or stops the server on command. Your roles decide who may do that, and if you like, a role puts itself on the whitelist.
- **Chat:** Read along and answer, announcements with colour gradients, polls, your own chat commands and messages for everyone who is away.
- **Look back:** What happened on the server in a year, with an image to share.
- **Console:** In real time, with completion for commands, quick commands and a search through old logs. After a crash it says in plain words what went wrong, often with a button to fix it.
- **AI:** With a key from Claude, GPT, Gemini and others, or entirely on your own machine with Ollama. It explains errors, suggests how to fix them, and does it once you agree.
- **Backups:** While the server is running, encrypted to S3 storage or to another machine over SFTP if you wish.
- **Performance:** Ticks, CPU and memory over 30 days, a measurement of what slows things down, suggestions you can apply and a look at what takes up disk space.
- **Tasks:** Back up, restart or run commands, by the clock or when something happens. Empty servers go to sleep if you like and wake up as soon as somebody joins.
- **Networks:** Several servers behind a Velocity proxy, connected in a few clicks.
- **Nodes:** Any number of machines in one interface. Servers move from one to the other with their worlds and backups. If you like, only the panel runs on the main machine.
- **Files and databases:** Editor with history, SFTP with password or SSH key, MariaDB for plugins.
- **Administration:** All machines with load and reachability, and first of all what needs you. Servers can be locked, machines put into maintenance.
- **People:** Three levels per server and ten individual rights, roles, quotas for own servers, invitations by link, a log of all changes and API keys.
- **Sign-in:** With password and second factor, with a passkey or through Discord, GitHub, Google and any service with OpenID Connect.
- **Templates:** A proven server as a pattern for others, with settings, mods or plugins and tasks.
- **Appearance:** Your name, logo and colour, 26 themes and custom ones, five sign-in designs and custom CSS.
- **Notifications:** In the bell, where you answer right away, straight to your phone, through Discord, Telegram, Slack, ntfy or to your own address, with a weekly report on Mondays. Plus a public status page and metrics for Prometheus.

If you come from Pterodactyl, you can [bring your servers along](docs/en/servers.md#moving-from-pterodactyl-and-others). The interface speaks German, English, French, Spanish, Italian, Dutch, Polish and Portuguese.

## Installation

You need a machine with Linux, rented or at home. Headland itself gets by with 140 MB of memory, a small Minecraft server needs another 2 GB. One command does the rest:

```sh
curl -fsSL https://raw.githubusercontent.com/MaximilianGT500/headland/main/install.sh | sudo bash
```

The script checks your machine and asks what should run on it: everything, only the panel, or only Minecraft servers as a node. If Docker is missing, it sets Docker up, and for a domain it takes care of HTTPS with Caddy. At the end it shows you the address where you create your account. Later, `sudo headland` opens a menu for everything else.

If you cloned the repository or downloaded it as a ZIP, run the same script in its folder:

```sh
sudo bash install.sh
```

### On Windows

With [Docker Desktop](https://www.docker.com/products/docker-desktop/), unpack the ZIP and double-click `install.cmd`. It asks the same questions and opens the browser at the end.

### Adding another machine

Under **Administration › Nodes › Add node**, Headland shows the finished command for the other machine. It gets script and program from your panel. There is more under [Nodes](docs/en/nodes.md).

### Just looking

In the browser it works without installing anything, in the [demo](https://lunoxia-studio.de/headland/demo/?lang=en). On your own computer with Node.js 24, made-up servers and without Docker:

```sh
git clone https://github.com/MaximilianGT500/headland.git
cd headland
npm ci && npm run build && HEADLAND_LANGUAGE=en npm run demo
```

All ways, including Docker Compose by hand, are in the [installation guide](docs/en/installation.md).

## Guides

| Guide                                              | What is in it                                                        |
| -------------------------------------------------- | -------------------------------------------------------------------- |
| [Installation](docs/en/installation.md)            | Script, Docker Compose, source code, first start                     |
| [Servers, modpacks and worlds](docs/en/servers.md) | What you can do with your servers, moving from Pterodactyl           |
| [Administration](docs/en/administration.md)        | Machines, people, roles, quotas, brand and themes                    |
| [Nodes](docs/en/nodes.md)                          | Connecting more machines, moving servers                             |
| [Domain and HTTPS](docs/en/https.md)               | Caddy, your own web server, SSH tunnel                               |
| [The .env explained](docs/en/env.md)               | Finished examples, every variable, common mistakes                   |
| [Operations](docs/en/operations.md)                | Updating, backing up, moving, forgotten password, API and Prometheus |
| [Development](docs/entwicklung.md) (in German)     | Contributing code, tests, new languages, new versions                |

## Security and data

Every Minecraft server runs isolated, without root and with access to nothing but its own folder. Headland itself needs the Docker socket and is therefore as powerful as root. Only make it reachable over HTTPS and turn on the second factor. There is more in [SECURITY.md](SECURITY.md) (in German), including how to report a vulnerability privately.

## Contributing

Bugs and ideas are welcome in the [issues](https://github.com/MaximilianGT500/headland/issues), and so are pull requests and better translations. English is fine. [CONTRIBUTING.md](CONTRIBUTING.md) explains how it works.

## License

[MIT](LICENSE). Headland is an independent project and is not affiliated with Mojang, Microsoft, Pterodactyl, Modrinth, CurseForge or the other projects mentioned. “Minecraft” is a trademark of Mojang Synergies AB.
