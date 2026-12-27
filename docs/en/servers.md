# Servers, modpacks and worlds

This is how you create a Minecraft server and what you can do with it afterwards.

- [Creating a server](#creating-a-server)
- [Templates](#templates)
- [Modpacks](#modpacks)
- [Moving from Pterodactyl and others](#moving-from-pterodactyl-and-others)
- [Mods and plugins](#mods-and-plugins)
- [Worlds and map](#worlds-and-map)
- [Players](#players)
- [Console and logs](#console-and-logs)
- [Files and SFTP](#files-and-sftp)
- [Databases](#databases)
- [Tasks](#tasks)
- [Performance](#performance)
- [Sleep and maintenance](#sleep-and-maintenance)
- [Connecting several servers](#connecting-several-servers)
- [Letting friends help](#letting-friends-help)

## Creating a server

1. Open **Servers › Create server**.
2. Choose the software and the version of Minecraft.
3. Give the server a name, memory and a port.
4. Accept the Minecraft EULA and click **Create server**.

Headland downloads the software, takes the right Java version and starts the server in its own container.

| Software | Take it if                                                          |
| -------- | ------------------------------------------------------------------- |
| Paper    | you want plugins and good speed. Right for most people              |
| Purpur   | Paper does not have enough settings for you                         |
| Folia    | a great many players are spread far apart. Few plugins work with it |
| Vanilla  | it should be exactly the game by Mojang                             |
| Fabric   | you want mods and a recent version of Minecraft                     |
| Quilt    | you have mods for Quilt, those for Fabric work too                  |
| NeoForge | you want large mods, from Minecraft 1.20.1                          |
| Forge    | you want large mods for older versions                              |
| Velocity | you want to [connect several servers](#connecting-several-servers)  |
| Own file | you have your own `.jar`                                            |

The memory is a fixed limit for the container. Java gets most of it, the rest is for everything around it. That way Linux does not end the server in the middle of a game.

You can change software and version later under **Settings › Version**. Headland makes a backup first. Going back to an older version of Minecraft only works with a new world or an old backup.

## Templates

When a server has proven itself, turn it into a pattern for others. Open it and choose **Save as template** in the menu at the top right. For the next server you pick it under **Create server › Template**.

| Comes along                                              | Stays behind                            |
| -------------------------------------------------------- | --------------------------------------- |
| Software, always in the latest version if you like       | Worlds and players                      |
| Java, CPU, backups, sleep and what happens after a crash | Port, name and passwords                |
| `server.properties` without seed and server list text    | Configuration files of mods and plugins |
| Tasks                                                    | Mods and plugins you uploaded yourself  |
| Mods and plugins from Modrinth and CurseForge            | Databases                               |

Headland downloads mods and plugins in the release that fits the version you choose. If there is none, it names the missing ones. If you want everything, including the world and all files, use **Copy** instead.

Under **Administration › Templates** you rename or delete them. Whoever has the right **Create servers** may save templates. People with a [quota](administration.md#own-servers-with-a-quota) can use them too.

## Modpacks

Under **Modpacks** you search the catalogues of Modrinth and CurseForge. For CurseForge, first enter an API key under **Administration › Settings**. You get it for free in the [CurseForge for Studios console](https://console.curseforge.com).

Headland sets up loader, Java and mods and leaves out what only the client needs. For a file, use **Create server › Modpack** with a `.mrpack` from Modrinth or a ZIP from CurseForge.

- **Updating:** When there is a new version, Headland shows it under **Mods**. An update keeps what you added, changed, switched off or deleted yourself. A backup is made first.
- **Sharing:** You can turn a server with mods into a `.mrpack` that your players load into their launcher.

Some authors only allow downloads on CurseForge itself. Headland tells you which mods those are. Download them there and drag them in under **Mods**.

## Moving from Pterodactyl and others

1. Create a backup in Pterodactyl and download it. Or pack the whole server folder as ZIP or TAR.
2. In Headland, open **Servers › Create server › Import** and drag the archive in.
3. Enter name, memory and port.

Headland recognises software, version, loader and Java from the files. Worlds, plugins and settings stay as they are. Such a backup does not contain databases. Download them as an SQL file and load them under [Databases](#databases).

If Pterodactyl still runs on the same machine, it keeps using its ports. Stop the server there before you start it in Headland.

## Mods and plugins

Under **Mods** or **Plugins** you see every file with its version, its source and whether it belongs on the server.

- **Searching** finds what suits your software and version. Headland takes missing dependencies along.
- **Updating** works one by one or for all at once, with a backup first. Headland only looks for updates when you ask it to.
- **Switching off** leaves the file in place, the server just does not load it any more.
- **Uploading** works with the mouse, also for several files at once.
- **Bedrock** sets up Geyser and Floodgate. After that, players on phones and consoles can join too, through port `19132` for UDP. This works with everything except Forge and Quilt.

Headland warns you when something is missing, sits in the folder twice or only belongs on the client.

## Worlds and map

**Map** draws your world from above, from Minecraft 1.13, with the players on it. Mark a section and you can bring it back from a backup or have it generated again. The rest of the world stays as it is.

It draws what is on disk. Minecraft saves by itself every few minutes, and **Save now and redraw** does it at once. While the map is open, Headland asks the running server about every ten seconds where everyone is. The server’s log then shows the command `data get entity`.

Under **Worlds** you can

- create a new one, with seed and type of world, and switch between worlds,
- import one or download it as a ZIP,
- reset the Nether or the End,
- **shrink** a world. This deletes chunks where hardly anyone has been. Before deleting, you see how much space it frees,
- change game rules with explanations while the server is running,
- install data packs from the catalogue and provide a resource pack for your players.

## Players

Everyone who has ever been there is listed here. A click shows inventory, ender chest, statistics and visits. You can kick, ban, add to the whitelist and make operators, on all servers at once if you like.

- **Earlier state** brings back inventory, experience and place from a backup when someone has lost everything.
- **Mining** shows how much ore somebody finds per 1,000 blocks. High values hint at X-ray, they do not prove it.
- **Your own buttons** are created under **Settings › Server**. They run a command for the player.

## Console and logs

The console follows in real time. Tab completes commands, the arrow keys bring back old ones, and at the top you filter for warnings, errors and chat.

If a server does not start or crashes, Headland reads the log and says why: too little memory, the wrong Java version, a missing mod, a port in use. Often there is a button next to it that fixes the problem.

### Asking the AI

If an AI is connected under [Administration](administration.md#ai-for-the-console), **Ask AI** appears next to the search. You ask it a question about the server, or you point at a red line and ask about exactly that. If a server crashes, the button is also next to the message above.

It looks things up itself: in the console, the crash report, settings, files, mods and plugins, and on Modrinth. The conversation shows what it has looked at. Once it knows the cause, it suggests steps, for example updating a plugin or changing a line in a file. For files you see the difference beforehand.

- Without your **Apply** it changes nothing.
- Before steps that touch files, mods, plugins or the version, Headland makes a backup.
- After that the server starts, and the AI checks in the log whether it helped.
- It may only do what you may do by hand. It is told to touch operators, bans and the whitelist only if you ask for exactly that.

Answers can be wrong. Read a suggestion before you apply it. Conversations stay for twelve hours, after that they are gone.

### Old logs

In the menu you can search all old logs of the server or put the current one on [mclo.gs](https://mclo.gs) to send somebody the link. Headland removes your players’ addresses first.

## Files and SFTP

Under **Files** you open, change, move and unpack everything in the server’s folder. **History** shows earlier versions of a file from your backups and what has changed.

For many files, use SFTP. An administrator turns it on under **Administration › Settings**. The server shows you the access details under **Files**. Your name and password from Headland apply, or an SSH key you add under **Account**. You only see the servers you may manage, including those on other nodes.

## Databases

Some plugins keep their data in MariaDB. Create a database under **Databases** and copy address, name and password into the plugin’s settings. MariaDB only starts with the first database and cannot be reached from outside.

You can load an SQL file from another server there, and download every database as well. Every backup of the server contains its databases.

## Tasks

A task consists of a time or an event and any number of steps, for example every night at four: make a backup, warn five minutes ahead, restart.

- **When:** daily, weekly, every few hours, at a fixed interval, with your own cron expression, or when something happens: the server starts, stops, crashes or lags, somebody comes or goes, nobody is there any more.
- **Steps:** run a command, write to players, wait, make a backup, restart, stop, start, notify, update mods and plugins.

## Performance

Headland measures ticks, CPU and memory every ten seconds and keeps the values for 30 days.

- **What slows it down?** watches the server for half a minute and shows which plugin, which mod or which part of the game takes the most time.
- **Suggestions** name settings and mods that help this very server, and apply them with a click.
- **Generate the world in advance** creates new chunks ahead of time, with the plugin or mod Chunky. After that it no longer lags when somebody starts exploring. Headland installs Chunky itself and restarts the server for it. The progress is at the top of the server’s pages, and you can pause it there. After a restart Headland carries on by itself.

## Sleep and maintenance

Under **Settings › Server** you let a server sleep when nobody is there. It then switches off and needs no memory any more. When somebody wants to join, it wakes up. Turn on the whitelist for this, otherwise strangers who scan the internet for servers wake it too.

**Maintenance** in the server’s menu stops it and shows your message in the server list until you start it again.

## Connecting several servers

With Velocity, players jump between your servers without changing the address.

1. Create a server with Velocity.
2. Stop the servers that should go behind it.
3. Open **Network** at the proxy, add them and save.

Headland closes the ports of the servers behind it and sets up sign-in and forwarding. Players switch with `/server`. Servers with Fabric, Quilt, Forge or NeoForge also need a mod for this, **Network** shows the secret for it. The servers may also run on [other nodes](nodes.md).

## Letting friends help

Under **Administration › People** you create an account for somebody or send a link that works once. For each server you give a level: **Watch**, **Moderate** or **Manage**, plus individual rights such as backups or files if you like. Anyone who should create servers gets a quota.

What each level allows and how roles work is explained under [Administration](administration.md#permissions-per-server). What somebody has changed is listed under **Administration › Activity log**.
