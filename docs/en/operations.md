# Operations

- [The command `headland`](#the-command-headland)
- [Updating](#updating)
- [Backing up worlds](#backing-up-worlds)
- [Offsite backup](#offsite-backup)
- [Backing up Headland itself](#backing-up-headland-itself)
- [Moving to another machine](#moving-to-another-machine)
- [Forgotten password](#forgotten-password)
- [Notifications](#notifications)
- [Status page and badges](#status-page-and-badges)
- [Prometheus and API](#prometheus-and-api)
- [What Headland stores and for how long](#what-headland-stores-and-for-how-long)
- [Who Headland talks to](#who-headland-talks-to)
- [Removing](#removing)

## The command `headland`

The installation script sets it up. On a [node](nodes.md) the commands for people and backups are missing, those are kept by the main machine.

| Command                         | What it does                                                   |
| ------------------------------- | -------------------------------------------------------------- |
| `sudo headland`                 | Shows a menu with everything you need here                     |
| `sudo headland status`          | Shows state, address, version and how many servers are running |
| `sudo headland logs`            | Shows the log and follows it                                   |
| `sudo headland start`, `stop`   | Starts or stops Headland. Your Minecraft servers keep running. |
| `sudo headland restart`         | Restarts Headland                                              |
| `sudo headland env`             | Opens [`.env`](env.md) and applies what you change             |
| `sudo headland update`          | Backs up the settings and installs the newest version          |
| `sudo headland backup [folder]` | Backs up people, settings and history                          |
| `sudo headland restore <file>`  | Restores such a backup                                         |
| `sudo headland code`            | Shows the address for the first account                        |
| `sudo headland users`           | Lists all people                                               |
| `sudo headland password <name>` | Resets a forgotten password                                    |
| `sudo headland uninstall`       | Removes Headland and its containers, the data stays            |

## Updating

```sh
sudo headland update
```

If Headland runs from a ZIP, unpack the new one over the old folder and then run `sudo bash install.sh --update` in it. `data` and `.env` stay.

Your Minecraft servers keep running, only the interface is gone for a few seconds. The command first backs up people and settings to `backups` and keeps the last three. If the update fails, the old settings stay in place.

With Docker Compose by hand:

```sh
docker compose pull
docker compose up -d
```

What is new is listed in the [changelog](../../CHANGELOG.md) (in German).

## Backing up worlds

You create backups at the server under **Backups**, or you leave it to a [task](servers.md#tasks). The server may keep running.

- The first backup copies everything, every further one only what has changed. Identical parts are stored only once.
- Without further settings, the last ten are kept, plus seven daily and four weekly ones. You change that under **Settings › Server**.
- Headland never cleans up a backup marked with **Keep permanently**.
- You can bring back everything or single folders. Headland backs up the present state first.
- **Check integrity** reads a backup from start to end and reports damaged parts.

You can bring back single things without the rest: a [section of the map](servers.md#worlds-and-map), the [state of a player](servers.md#players) or an [earlier version of a file](servers.md#files-and-sftp).

## Offsite backup

Backups on the same machine do not help when it breaks. Under **Administration › Offsite backup** every backup is also stored somewhere else:

- in S3 storage, for example from Hetzner, Backblaze, Cloudflare, AWS or your own MinIO,
- or over SFTP on another machine.

Enter a passphrase. Everything is then encrypted with AES-256 before it leaves your machine. Keep it outside the machine, without it nobody can open the backups, not even you.

On a new machine you set up the same offsite backup. Headland then shows all servers stored there and gets them back with **Bring back**, including worlds, settings and tasks.

## Backing up Headland itself

```sh
sudo headland backup
```

The file ends up in `/opt/headland/backups` and contains people, settings, keys, your logo and history, but no worlds. Keep it in a safe place. This is how you restore it:

```sh
sudo headland restore /opt/headland/backups/headland-2026-12-24-120000.tar.gz
```

Without the command `headland`:

```sh
docker compose exec -T headland headland backup > headland.tar.gz
docker compose stop headland
docker compose run --rm -T --no-deps headland headland restore < headland.tar.gz
docker compose up -d
```

## Moving to another machine

The easiest way is to make the new machine a [node](nodes.md) first and move the servers one by one. They are then only off for a short time.

If everything should go at once, copy the whole folder. If you installed Headland somewhere other than `/opt/headland`, use that path:

1. Stop all servers in Headland.
2. Remove Headland from the old machine, the data stays: `sudo headland uninstall`
3. Copy the folder to the new machine, with permissions and owners. This needs `rsync` on both machines:

   ```sh
   sudo rsync -aHAX --numeric-ids /opt/headland/ root@new-machine:/opt/headland/
   ```

4. Run the script there. It finds the files and only sets up what is missing:

   ```sh
   sudo bash /opt/headland/install.sh
   ```

5. Enter the new address in your DNS.

## Forgotten password

```sh
sudo headland password emi
```

Headland sets a new password and shows it. It also ends all sessions of this person and turns off their second factor. Without the command `headland`:

```sh
docker compose exec headland headland password emi
```

## Notifications

Headland reaches you in three ways: in the [bell](#the-bell) in the interface, [on your devices](#on-your-phone-and-computer) and [in your channels](#in-your-channels). For each of them you choose what interests you:

| Topic      | Events                                                                                                                                         |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| Whitelist  | Somebody wants to join in, is at the door, was invited, moves up, their access has expired, or somebody was away for too long                  |
| Servers    | Crashed, lagging, started, stopped, CPU, memory or disk space short, machine unreachable                                                       |
| Players    | Here for the first time, joined, left, died, completed an advancement                                                                          |
| Day to day | Backup finished or failed, [task](servers.md#tasks) failed, updates available, sign-in from a new device, an event is coming up, weekly report |

The weekly report comes on Mondays at nine: who played for how long and whether the server crashed.

### The bell

It is at the top next to the name and shows how much is new. Everybody has their own choice and only sees what they may see. Anything about the whitelist only goes to people who have the right **Players** at the server.

- **Waiting for you** is at the very top: you accept requests right there, and whoever is at the door gets in with one click. You also start a crashed server again from there.
- **Set up notifications** opens the choice by event and by server. With **Show right away**, every piece of news also pops up at the edge at once.
- **Also when these people join:** Pick single players. You find this under **Players** for each person.

### In your channels

Under **Administration › Notifications** you connect Discord, Telegram, Slack, ntfy or an address of your own, a different channel for each server if you like. The chat from the game can go there too.

On Discord, a status message also keeps track of which servers are on and who is playing. If the chat should go the other way too, connect a [bot of your own](administration.md#discord). Your own address gets every event as JSON by `POST`. The header `x-headland-signature` contains the signature with HMAC-SHA256, so that your program can check whether the message is genuine.

### On your phone and computer

Under **Account › Notifications on your devices**, Headland also reaches you directly on your device, even while the browser is closed. Everybody decides for themselves what they get, and only hears about servers they may see.

- Headland needs a domain with [HTTPS](https.md) for this.
- On iPhone and iPad it works from iOS 16.4. Add Headland to the home screen through **Share** first and open it from there.
- **Quiet at night:** You decide from when to when. Crashes, short memory and machines that are down still come through.
- Delivery goes through the browser’s service, that is Google, Mozilla, Apple or Microsoft. Headland encrypts the content beforehand, only your device can read it.

## Status page and badges

At `/status`, people without an account can see which servers are running. A server only appears there once you turn it on under **Settings › Server**, with the number of players or their names if you like. Heading, text and [notices](administration.md#notices) are set in the administration.

For your website or a forum there is a badge for each of these servers. The eight characters are in the server’s address in Headland:

```html
<img src="https://panel.example.com/api/status/k3v9x2ab.svg" alt="Survival" />
```

## Prometheus and API

Everything the interface can do also works through the API at `/api`. Create a key under **Account › API keys**, for all servers or just one, for watching, moderating or managing:

```sh
curl -H 'Authorization: Bearer hl_your-key' https://panel.example.com/api/servers
```

Restarting a server:

```sh
curl -X POST -H 'Authorization: Bearer hl_your-key' -H 'Content-Type: application/json' \
  -d '{"action":"restart"}' https://panel.example.com/api/servers/k3v9x2ab/power
```

Metrics for Prometheus are at `/api/metrics`. The key for them has to belong to an administrator and allow managing all servers:

```yaml
scrape_configs:
  - job_name: headland
    scheme: https
    metrics_path: /api/metrics
    authorization:
      credentials: hl_your-key
    static_configs:
      - targets: [panel.example.com]
```

| Metric                                                               | What it shows                                |
| -------------------------------------------------------------------- | -------------------------------------------- |
| `headland_server_up`                                                 | Whether the server is running                |
| `headland_server_players`, `headland_server_slots`                   | Players online and players allowed           |
| `headland_server_tick_milliseconds`                                  | Average length of a tick, from 50 ms it lags |
| `headland_server_cpu_percent`                                        | CPU, 100 is one core                         |
| `headland_server_memory_bytes`, `headland_server_memory_limit_bytes` | Memory in use and allowed                    |
| `headland_host_memory_bytes`, `headland_host_memory_used_bytes`      | Memory of every machine                      |
| `headland_host_disk_bytes`, `headland_host_disk_used_bytes`          | Disk space of every machine                  |

## What Headland stores and for how long

Everything is in the `data` folder next to `compose.yaml`:

| Folder or file | What is in it                                                                           |
| -------------- | --------------------------------------------------------------------------------------- |
| `headland.db`  | People, permissions, settings, keys for other services, history and measurements        |
| `servers`      | One folder per Minecraft server with worlds, plugins and settings                       |
| `backups`      | The backups, split into blocks. You can look at and download them in the interface      |
| `database`     | Your plugins’ databases                                                                 |
| `brand`        | Your logo, the icon and the sign-in image                                               |
| `cache`        | Downloaded software, modpacks and pictures. You may delete it while Headland is stopped |

| What                                        | How long                             |
| ------------------------------------------- | ------------------------------------ |
| Events such as chat, joins and commands     | 30 days                              |
| Measurements                                | 30 days, two of them in full detail  |
| Load and reachability of the machines       | 30 days                              |
| Visits of players                           | one year                             |
| Playing time and last IP address of players | until you delete the server          |
| Sign-ins with device and IP address         | 30 days after the last visit         |
| Passkeys and connected accounts             | until you delete them                |
| Places on the map                           | until you delete them                |
| Notes, warnings and bans                    | until you delete them                |
| Whitelist entries and who got in how        | until the person is off the list     |
| History of the whitelist                    | 180 days                             |
| Who tried to join in vain                   | 14 days after, 180 days if hidden    |
| Keys and who redeemed them                  | until you delete them                |
| News in the bell                            | 30 days                              |
| Messages for later                          | until they are read, 90 days at most |
| Events and decided requests                 | 60 days afterwards                   |
| Devices for notifications                   | until you turn them off              |
| Polls                                       | the last 20 per server               |
| Contests                                    | the last 40 per server               |
| Bot token and connected channels on Discord | until you disconnect them            |
| Activity log                                | one year                             |
| Conversations with the AI                   | 12 hours, only in memory             |
| How often the AI was asked, per person      | 90 days                              |

## Who Headland talks to

Headland sends no usage data to us or anyone else. It only connects to the outside when it needs something:

| Destination                                                | What for                                                                |
| ---------------------------------------------------------- | ----------------------------------------------------------------------- |
| Docker Hub                                                 | Java and MariaDB                                                        |
| Mojang, Paper, Purpur, Fabric, Quilt, Forge, NeoForge      | Versions and downloads of the software                                  |
| Mojang                                                     | Names and faces of players                                              |
| Mojang                                                     | The game itself, for the pictures of the items, can be off              |
| Modrinth, CurseForge                                       | Mods, plugins, modpacks and data packs                                  |
| GeyserMC                                                   | Geyser and Floodgate, if you set up Bedrock, and names from there       |
| GitHub, Modrinth, CurseForge                               | Twice a day, whether there are new versions, can be off                 |
| GitHub, project `misode/mcmeta`                            | Names of items, biomes and advancements, commands to complete           |
| Discord, GitHub, Google or your sign-in service            | Only if you set it up under **Administration › Sign-in**                |
| mclo.gs                                                    | Only if you share a log                                                 |
| Discord, for the bot                                       | Only if you connect it under **Administration › Discord**               |
| The provider of your AI                                    | Only if you connect one under **Administration › AI** and somebody asks |
| Discord, Telegram, Slack, ntfy, your S3 storage or machine | Only if you set it up                                                   |
| Google, Mozilla, Apple, Microsoft                          | Only if you turn on notifications on a device, encrypted                |

The browser loads everything from Headland itself, including fonts and pictures. The heads of the players next to their messages in the Discord channel are fetched by Discord from mc-heads.net.

## Removing

```sh
sudo headland uninstall
```

This ends Headland and all of its Minecraft servers on this machine and removes the containers. The servers save their worlds first. Worlds, backups and settings stay until you delete them yourself. At the end it shows the command for that.
