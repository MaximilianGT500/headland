# Installation

Headland runs as one container next to your Minecraft servers. Setting it up takes about five minutes, most easily with the script.

- [What you need](#what-you-need)
- [What runs on which machine](#what-runs-on-which-machine)
- [With the installation script](#with-the-installation-script)
- [With Docker Compose](#with-docker-compose)
- [From source](#from-source)
- [Without a container for Headland](#without-a-container-for-headland)
- [On Windows](#on-windows)
- [On macOS](#on-macos)
- [Just looking](#just-looking)
- [The first start](#the-first-start)
- [When something does not work](#when-something-does-not-work)

## What you need

| What       | How much                                                                                                                |
| ---------- | ----------------------------------------------------------------------------------------------------------------------- |
| Machine    | Linux on `amd64` or `arm64`, rented or at home. You need root access. Windows works with [Docker Desktop](#on-windows). |
| Memory     | About 140 MB for Headland. Add your servers: a small one needs 2 GB, a large modpack 8 GB and more.                     |
| Disk space | About 400 MB for the image. Worlds and backups usually need more than 10 GB.                                            |
| Docker     | Version 25 or newer, with Compose 2.24 or newer. If Docker is missing, the script sets it up.                           |
| Ports      | `25565` for your players. One more for every further server, normally from `25566` upwards.                             |
| Domain     | Optional. Without a domain you reach Headland through an [SSH tunnel](https.md#ssh-tunnel).                             |

If Docker runs on a virtual server with OpenVZ or LXC, ask your provider first whether containers are allowed.

## What runs on which machine

Headland consists of the panel, that is the interface in the browser, and your Minecraft servers. Both can run on one machine or apart:

| Layout                                | When it fits                                                                               |
| ------------------------------------- | ------------------------------------------------------------------------------------------ |
| Everything on one machine             | For most people. More machines join later as [nodes](nodes.md).                            |
| Only the panel, the servers elsewhere | The panel sits on a small rented machine, the games run on strong machines at home.        |
| Panel with servers plus nodes         | One machine is no longer enough, or friends add theirs. Servers move between the machines. |

You do not have to commit to anything. You change it in the browser under **Administration › Nodes** or in the menu of the script.

## With the installation script

```sh
curl -fsSL https://raw.githubusercontent.com/MaximilianGT500/headland/main/install.sh | sudo bash
```

The script first checks the machine and then asks a few questions. You choose with the arrow keys, Enter continues, Esc goes one step back:

1. Which language Headland speaks.
2. What should run on this machine: everything, only the panel, or only Minecraft servers as a node.
3. How you reach the panel: through a domain with HTTPS, through your own web server, in the home network, or only from the machine itself. There is more under [Domain and HTTPS](https.md).
4. At the end all answers are listed, including ports, time zone and folder. Every line can still be changed. The script only changes something once you choose **Start**.

After that everything runs by itself. If Docker is missing, the official script from get.docker.com sets it up. Then the script gets the image, starts Headland and shows you the address where you create your account.

The finished image comes from the GitHub Container Registry. If it cannot be downloaded from there, the script builds it on your machine from the source code, which takes a few minutes.

What it does is written to `/var/log/headland-install.log`. If you want to read the script first, download it and run it afterwards:

```sh
curl -fsSLO https://raw.githubusercontent.com/MaximilianGT500/headland/main/install.sh
less install.sh
sudo bash install.sh
```

### The menu

Once Headland is installed, the same call shows a menu, and so does `sudo headland`. There you update, change the access, the ports or the role, back up and restore, follow the log, repair an installation or remove it. All commands for scripts are listed under [Operations](operations.md#the-command-headland).

### Options

With options it works without questions:

```sh
curl -fsSL https://raw.githubusercontent.com/MaximilianGT500/headland/main/install.sh | sudo bash -s -- --domain panel.example.com --yes
```

| Option           | Meaning                                                                                                                       |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `--role ROLE`    | What runs here: `all` for everything, `panel` for only the panel, `node` for only Minecraft servers                           |
| `--node KEY`     | Set the machine up as a [node](nodes.md), the panel shows the key                                                             |
| `--from ADDRESS` | Address of the panel. The node then gets the program from there                                                               |
| `--access KIND`  | Access to the panel: `domain` with Caddy, `own` for your web server, `lan` in the home network, `local` only from the machine |
| `--domain NAME`  | Domain for HTTPS                                                                                                              |
| `--proxy KIND`   | Who takes care of HTTPS: `caddy` or `own`. Otherwise the script decides                                                       |
| `--port NUMBER`  | Port on the machine, default `8080`, as a node `8081`                                                                         |
| `--bind ADDRESS` | Address the port listens on                                                                                                   |
| `--ports RANGE`  | Ports for Minecraft servers, default `25565-25664`                                                                            |
| `--zone NAME`    | Time zone for schedules and history, for example `Europe/Berlin`                                                              |
| `--lang CODE`    | Language of Headland: `de`, `en`, `fr`, `es`, `it`, `nl`, `pl` or `pt`                                                        |
| `--dir FOLDER`   | Installation folder, default `/opt/headland`                                                                                  |
| `--update`       | Update an existing installation                                                                                               |
| `--menu`         | Show the menu of an existing installation                                                                                     |
| `--check`        | Only check whether the machine is suitable, without changing anything                                                         |
| `--yes`          | Ask nothing                                                                                                                   |

A second call with options changes the settings and updates Headland along the way, for example when you add a domain later:

```sh
sudo bash /opt/headland/install.sh --domain panel.example.com
```

## With Docker Compose

The image is in the GitHub Container Registry as `ghcr.io/maximiliangt500/headland`, for `amd64` and `arm64`.

```sh
mkdir headland && cd headland
curl -fsSLO https://raw.githubusercontent.com/MaximilianGT500/headland/main/compose.yaml
curl -fsSL -o .env https://raw.githubusercontent.com/MaximilianGT500/headland/main/.env.en.example
docker compose up -d
docker compose logs headland
```

The log contains the address for setting up. At first Headland only listens on `127.0.0.1:8080`. How to reach it under a domain is described in [Domain and HTTPS](https.md), all settings in [The .env explained](env.md).

`compose.yaml` mounts two things:

- `./data` next to the file. Worlds, backups, settings and Headland’s database live there. There are no Docker volumes.
- The Docker socket. Through it Headland starts a separate container for every Minecraft server. What that means for security is described in [SECURITY.md](https://github.com/MaximilianGT500/headland/blob/main/SECURITY.md) (in German).

Headland gives up its root rights at the start and runs as user 1000, and so do your Minecraft servers. They own the `data` folder, other users of the machine cannot read it. You can set another number with [`RUN_AS`](env.md#rarely-needed).

Put your own changes into a `compose.override.yaml` next to it. Docker picks it up by itself, and an update leaves it alone.

## From source

If you cloned the repository or downloaded it as a ZIP, the script builds the image on the spot:

```sh
git clone https://github.com/MaximilianGT500/headland.git
cd headland
sudo bash install.sh
```

Your data is then in this folder under `data`. By hand it works like this:

```sh
cp .env.en.example .env
docker compose up -d --build
docker compose logs headland
```

## Without a container for Headland

Headland itself also runs directly on Node.js 24 or newer. You still need Docker for the Minecraft servers.

```sh
git clone https://github.com/MaximilianGT500/headland.git
cd headland
npm ci
npm run build
cp .env.en.example .env
npm start
```

The user who starts Headland must be allowed to use Docker, so it has to be in the group `docker`. Enter its numbers as `RUN_AS` in `.env`, `id` shows them. Instead of `APP_PORT` and `APP_BIND` you use [`PORT` and `HOST`](env.md#without-a-container) here.

To have Headland running again after the machine restarts, create a service, for example `/etc/systemd/system/headland.service`:

```ini
[Unit]
Description=Headland
After=network-online.target docker.service
Wants=network-online.target
Requires=docker.service

[Service]
User=emi
WorkingDirectory=/opt/headland
ExecStart=/usr/bin/node --env-file-if-exists=.env server/index.ts
Restart=on-failure

[Install]
WantedBy=multi-user.target
```

```sh
sudo systemctl enable --now headland
```

## On Windows

You need [Docker Desktop](https://www.docker.com/products/docker-desktop/) and the ZIP of Headland.

1. Unpack the ZIP into a folder that may stay. Your worlds will be kept there later.
2. Double-click `install.cmd`. It asks for language, role, access and port, builds the image, starts Headland and opens the browser. If Windows warns because the file comes from the internet, choose **More info** and **Run anyway**.
3. If the Windows firewall asks, allow access. Otherwise nobody can reach you.

If you open `install.cmd` again later, it shows a menu for updating, changing and stopping. In PowerShell the same works with options, for example only the panel in the home network:

```powershell
powershell -ExecutionPolicy Bypass -File install.ps1 -Role panel -Access lan
```

For a new version, unpack the new ZIP over the old folder. `data` and `.env` stay, then choose **Rebuild and start** in the menu.

Docker reads worlds more slowly from a Windows drive than on Linux. If it gets sluggish, put the folder into WSL, for example under `\\wsl$\Ubuntu\opt\headland`, and follow the guide for Linux there. How much memory Docker may use is set in Docker Desktop under **Settings › Resources**.

## On macOS

On macOS every container runs in a virtual machine. That is enough for trying things out: install Docker Desktop and follow [From source](#from-source) by hand. For a server with players, use a machine with Linux.

## Just looking

In the browser it works without installing anything, in the [demo](https://lunoxia-studio.de/headland/demo/?lang=en). On your own computer you start Headland with made-up servers, players and worlds like this:

```sh
git clone https://github.com/MaximilianGT500/headland.git
cd headland
npm ci
npm run build
HEADLAND_LANGUAGE=en npm run demo
```

Then open `http://127.0.0.1:8080`. You do not need Docker for this, and everything is gone once you quit.

## The first start

1. Open the address shown by the script or the log. It ends with `/einrichten?code=…`.
2. Choose the language, a name and a password of at least ten characters. This is the administrator’s account.
3. Headland asks where your Minecraft servers run. If you add other machines, connect them right here as [nodes](nodes.md).
4. Enter the address your players use to reach the machine. Headland then shows it everywhere for copying.
5. Create the first server. The first time, Headland downloads Java, which takes a minute.
6. Open the port in your firewall, for the first server `25565` for TCP. If the machine is at home, forward it in your router as well.

You find the questions again under `/start`, and all of it can also be changed in the **Administration**.

What else there is, is described in [Servers, modpacks and worlds](servers.md). This command shows the address for setting up once more:

```sh
sudo headland code
```

## When something does not work

| What happens                                | What is behind it                                                                                                                                                                           |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| “Docker cannot be reached”                  | The service is not running, or the socket is missing in `compose.yaml`. Check with `systemctl status docker`.                                                                               |
| “The image … cannot be downloaded”          | The machine does not reach Docker Hub, or today’s limit there is used up. Wait a few hours, or fetch the image yourself: `docker login`, then `docker pull` with the name from the message. |
| “Port … is already in use”                  | Another program uses it. Give the server another one under **Settings**, or stop the other program.                                                                                         |
| Players cannot join the server, but you can | The port is not open in the firewall, at your provider or in the router. Test from a computer outside your network.                                                                         |
| The page does not load                      | Without a domain, Headland is only open on the machine itself. Open an [SSH tunnel](https.md#ssh-tunnel).                                                                                   |
| “Headland cannot find its own container”    | Enter the full path of the `data` folder as [`DATA_HOST_DIR`](env.md#rarely-needed) in `.env`.                                                                                              |
| A server does not start                     | The reason is shown above the console, often with a button that fixes it. If there is nothing, [searching the logs](servers.md#console-and-logs) helps.                                     |

If you get stuck, open an [issue](https://github.com/MaximilianGT500/headland/issues). Remove passwords and addresses first.
