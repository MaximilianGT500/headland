# The .env explained

The `.env` decides under which address Headland can be reached and what it uses Docker with. Everything else is set in the browser under **Settings**. You only need the file if the defaults do not suit you.

- [How to change it](#how-to-change-it)
- [Finished examples](#finished-examples)
- [Address and port](#address-and-port)
- [HTTPS](#https)
- [Minecraft servers](#minecraft-servers)
- [SFTP](#sftp)
- [Node](#node)
- [Only the panel](#only-the-panel)
- [Rarely needed](#rarely-needed)
- [Without a container](#without-a-container)
- [Common mistakes](#common-mistakes)

## How to change it

With the installation script:

```sh
sudo headland env
```

The command opens the file, checks it when you save and starts Headland with the new values. Without it, `.env` sits next to `compose.yaml`, and you apply changes like this:

```sh
docker compose up -d
```

Your Minecraft servers keep running meanwhile. `docker compose restart` is not enough, it does not read the file again.

You write `NAME=value`, without spaces around the equals sign. Lines that start with `#` do not count.

## Finished examples

### Domain, Caddy takes care of HTTPS

```ini
DOMAIN=panel.example.com
COMPOSE_PROFILES=caddy
TRUST_PROXY=1
```

### Domain, you already have a web server

```ini
DOMAIN=panel.example.com
TRUST_PROXY=1
```

How to set it up is described under [Your own web server](https.md#your-own-web-server).

### At home, without a domain

```ini
APP_BIND=0.0.0.0
```

Headland then answers at `http://ADDRESS-OF-THE-MACHINE:8080`. Without HTTPS your password travels in plain text, so only do this at home.

### Another machine as a node

```ini
NODE_KEY=the-key-from-headland-goes-here
APP_BIND=0.0.0.0
APP_PORT=8081
SFTP_BIND=127.0.0.1
```

There is more under [Nodes](nodes.md).

### Only the panel, the servers run on nodes

```ini
PANEL_ONLY=1
DOCKER_SOCKET=/dev/null
```

Headland then creates no servers on this machine and can no longer get at Docker. On Windows, leave out the second line.

## Address and port

| Variable      | Default     | Meaning                                                                                                                                       |
| ------------- | ----------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `APP_PORT`    | `8080`      | The port of the interface on your machine                                                                                                     |
| `APP_BIND`    | `127.0.0.1` | Who can reach the port. `127.0.0.1` is only the machine itself, `0.0.0.0` is everyone.                                                        |
| `TRUST_PROXY` | `0`         | `1` if a web server sits in front. Headland then reads the visitor’s address from its header. Without a web server in front it has to be `0`. |

Docker opens ports past `ufw`. With `APP_BIND=0.0.0.0`, only a firewall in front of the machine helps, for example that of your provider.

## HTTPS

| Variable           | Default | Meaning                                                                                                                |
| ------------------ | ------- | ---------------------------------------------------------------------------------------------------------------------- |
| `DOMAIN`           | empty   | The domain under which Headland can be reached. Caddy fetches the certificate for it, the command `headland` shows it. |
| `COMPOSE_PROFILES` | empty   | With `caddy`, Caddy starts alongside. Ports 80 and 443 have to be free for that.                                       |

## Minecraft servers

| Variable         | Default                      | Meaning                                                                                                                                                    |
| ---------------- | ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `PORT_RANGE`     | `25565-25664`                | Headland takes the port for a new server from this range. You can also enter another one when creating the server.                                         |
| `JAVA_IMAGE`     | `eclipse-temurin:{java}-jre` | Where Java comes from. Headland replaces `{java}` with 8, 11, 17, 21 or 25, depending on what the server needs. Any image with `java` in its path will do. |
| `DATABASE_IMAGE` | `mariadb:12.3`               | The image for [databases](servers.md#databases). It only starts with the first database. Only ever move to a newer version, MariaDB cannot go back.        |

## SFTP

SFTP is off until you turn it on under **Administration › Settings**.

| Variable    | Default   | Meaning                                                                   |
| ----------- | --------- | ------------------------------------------------------------------------- |
| `SFTP_PORT` | `2022`    | The port for programs such as FileZilla or WinSCP                         |
| `SFTP_BIND` | `0.0.0.0` | Who can reach it. With `127.0.0.1` it is only open on the machine itself. |

## Node

| Variable        | Default | Meaning                                                                                                                          |
| --------------- | ------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `NODE_KEY`      | empty   | With a key here, the machine belongs to another Headland and has no interface of its own. You get the key there under **Nodes**. |
| `HEADLAND_FROM` | empty   | The address of the panel the node gets its program from. The installation script fills it in.                                    |

## Only the panel

| Variable        | Default                | Meaning                                                                                                                                  |
| --------------- | ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `PANEL_ONLY`    | `0`                    | With `1`, no Minecraft servers run on this machine and Headland does not ask for Docker. Without this line you switch it in the browser. |
| `DOCKER_SOCKET` | `/var/run/docker.sock` | Which socket `compose.yaml` puts into the container. `/dev/null` takes away its access to Docker.                                        |

## Rarely needed

| Variable            | Default                       | Meaning                                                                                                                                                                                  |
| ------------------- | ----------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `TZ`                | `Europe/Berlin`               | Time zone for schedules, daily backups and history                                                                                                                                       |
| `HEADLAND_LANGUAGE` | `de`                          | Language of Headland until another one is chosen under **Settings**: `de`, `en`, `fr`, `es`, `it`, `nl`, `pl` or `pt`                                                                    |
| `RUN_AS`            | `1000:1000`                   | User and group that Headland and the Minecraft servers run as. Stop your servers before you change it. Headland then hands over the `data` folder at the next start.                     |
| `APP_TAG`           | `latest`                      | Which version of the image runs, for example `0.3` or `0.3.0`                                                                                                                            |
| `DOCKER_HOST`       | `unix:///var/run/docker.sock` | Where Headland finds Docker. A socket proxy works as `tcp://proxy:2375`.                                                                                                                 |
| `DATA_HOST_DIR`     | empty                         | The `data` folder as the machine sees it, for example `/opt/headland/data`. Headland finds it by itself. You only need it if the start-up message says it cannot find its own container. |

## Without a container

If you start Headland [directly with Node.js](installation.md#without-a-container-for-headland), these three apply instead of `APP_PORT` and `APP_BIND`:

| Variable   | Default     | Meaning                                     |
| ---------- | ----------- | ------------------------------------------- |
| `PORT`     | `8080`      | The port of the interface                   |
| `HOST`     | `127.0.0.1` | The address it listens on                   |
| `DATA_DIR` | `data`      | The folder for worlds, backups and settings |

## Common mistakes

| What happens                                  | What is behind it                                                                                            |
| --------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| A change has no effect                        | `docker compose restart` does not read the file again. Use `docker compose up -d` or `sudo headland env`.    |
| “Too many attempts” although you made no typo | `TRUST_PROXY` is `0` although a web server sits in front. Headland then takes all visitors for the same one. |
| A message at the start says a value is wrong  | The value has the wrong form. The message names the variable and gives an example.                           |
| Access to Docker is not allowed               | Headland runs without a container, and the user is not in the group `docker`. Add it and sign in again.      |
