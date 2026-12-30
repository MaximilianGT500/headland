# Servers, modpacks and worlds

This is how you create a Minecraft server and what you can do with it afterwards.

- [Creating a server](#creating-a-server)
- [Templates](#templates)
- [Modpacks](#modpacks)
- [Moving from Pterodactyl and others](#moving-from-pterodactyl-and-others)
- [Mods and plugins](#mods-and-plugins)
- [Worlds and map](#worlds-and-map)
- [Players](#players)
- [Whitelist](#whitelist)
- [Game master](#game-master)
- [Meeting point and public page](#meeting-point-and-public-page)
- [Chat, announcements and polls](#chat-announcements-and-polls)
- [Look back](#look-back)
- [Console and logs](#console-and-logs)
- [Files and SFTP](#files-and-sftp)
- [Databases](#databases)
- [Tasks](#tasks)
- [Text in the server list and note](#text-in-the-server-list-and-note)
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
- **Test in a copy first** starts a copy of the server with the new files, without your worlds. If it does not start, Headland finds the update that causes it, leaves it out and installs the rest. The copy needs as much memory as the server itself. This also works in [tasks](#tasks), for example every Sunday at four.
- **Switching off** leaves the file in place, the server just does not load it any more.
- **Uploading** works with the mouse, also for several files at once.
- **Bedrock** sets up Geyser and Floodgate. After that, players on phones and consoles can join too, through port `19132` for UDP. This works with everything except Forge and Quilt.

Headland warns you when something is missing, sits in the folder twice or only belongs on the client.

### Which file is to blame?

If a server does not start and the message does not say why, press **Find the cause** in the console or under **Mods**. Headland then starts copies of the server with fewer and fewer files until it is clear which one prevents the start, or which ones do not get along. It keeps whatever a mod needs to run. With a hundred mods that usually takes ten to fifteen starts.

Your server and your worlds stay untouched: the copy has a new world, no open port and at first no connection to the outside. If it starts with all files, the world is the cause, and Headland tells you that too.

### Before changing the version

Under **Settings › Version**, **Check for …** asks Modrinth and CurseForge whether each of your mods or plugins already has a file for the new version. That way you know before the change what will be missing afterwards. Files that come from neither catalogue are marked as such.

### Settings as a form

Many plugins and mods have a file with settings. Headland turns it into a form with switches, numbers and lists and shows what the author explains about each of them in the file. You open it at the plugin or mod under **Settings**, or under **Files** with **Form**.

- Only the line in question is changed. Comments and order stay as they are.
- It works with YAML, TOML, JSON, HOCON, `.properties` and `.cfg`. Whatever can only be changed in the text is listed below the form.
- Most of it only takes effect from the next start.

### Voice chat

With [Simple Voice Chat](https://modrepo.de/minecraft/voicechat/wiki), players who stand close to each other in the game can hear each other.

1. Open the tab **Voice chat** under **Plugins** or **Mods** and click **Set up voice chat**. Headland installs it and gives it a port of its own, a different one for each server if there are several.
2. Restart the server.
3. Forward the port shown there in your router, usually `24454`, and do it as **UDP**. The Minecraft port is not enough for this.
4. Anyone who wants to talk installs the same mod in their own Minecraft. Everyone else plays as usual.

Whether somebody can be reached is something you check in the game with `/voicechat test Emi`. Behind a proxy you set up the voice chat on every server behind it, not on the proxy. If such a server runs on a different machine than the proxy, enter the address of its machine as `voice_host` in the settings of the mod.

## Worlds and map

**Map** shows your world, from Minecraft 1.13, with the players on it. At the top you switch between:

- **Flat** is the map from above. Mark a section and you can bring it back from a backup or have it generated again. The rest of the world stays as it is.
- **3D** builds the world with its mountains and valleys. Drag to move, use the right mouse button to turn and tilt, or two fingers on a phone. **Fly around** circles the spot by itself. Your browser needs WebGL 2 for this.

You can save both views as an image, the flat one also as a whole map. There is more:

- **Time travel:** Every backup is a moment on the slider. You see how the world has grown, pull a comparison between then and now across the map, highlight changed blocks or save it all as a video.
- **Day and night:** In 3D you set the time of day. In the evening the shadows grow long, at night torches and windows glow.
- **Layers:** Biomes, busy areas, slime chunks, the grid with chunks and regions, and the world border, which you can also set there.
- **Search the world:** The nearest village, the nearest Nether fortress or a biome. The running server does the searching and may stutter briefly over long distances. You can jump straight to coordinates.
- **Measure:** How far it is from one point to the next.

You can remember **places** with a name and a colour, for example the harbour or the village. Everyone who may see the server finds them on the map. If you like, it also shows beds and the spot where somebody last died. Anyone who is playing can be teleported to any spot from there.

It draws what is on disk. Minecraft saves by itself every few minutes, and **Save now and redraw** does it at once. While the map is open, Headland asks the running server about every ten seconds where everyone is. The server’s log then shows the command `data get entity`.

Under **Worlds** you can

- create a new one, with seed and type of world, and switch between worlds,
- import one or download it as a ZIP,
- reset the Nether or the End,
- **shrink** a world. This deletes chunks where hardly anyone has been. Before deleting, you see how much space it frees,
- change game rules with explanations while the server is running,
- install data packs from the catalogue and provide a resource pack for your players.

## Players

Everyone who has ever been there is listed here. A click shows inventory and ender chest [with the pictures from the game](#pictures-from-minecraft), plus statistics and visits. You can kick, ban and make operators, on all servers at once if you like. Who may join at all is decided under [Whitelist](#whitelist).

- **Look at items and take them away:** Move over a slot to see enchantments, durability and, for shulker boxes, what is inside. A click offers **Take away** while the person is playing. This works from Minecraft 1.17.
- **Earlier state** brings back inventory, experience and place from a backup when someone has lost everything.
- **Mining** shows how much ore somebody finds per 1,000 blocks. High values hint at X-ray, they do not prove it.
- **Your own buttons** are created under **Settings › Server**. They run a command for the player.
- **Times** shows on which days and at what time it is busiest, and when a restart disturbs the fewest people.
- **Rewards** run a command as soon as somebody has played long enough, once or every time. Headland checks this every minute.
- **Advancements** shows who has completed which ones in Minecraft and what is still missing, with the names from the game.
- **Timed bans:** One hour, one week or forever. After that Headland unbans the person by itself.
- **Record:** Notes and warnings about a person. Kicks and bans made in the panel show up there by themselves.
- **Messages for later** are read in the chat on the next visit. Under **Chat** you can let players leave them for each other too, with `!post Emi See you tomorrow`.
- **Tell me when somebody joins:** You find this under **Actions** for every player. The [bell](operations.md#the-bell) then tells you as soon as the person joins.

### What is where?

Under **Players › Items** Headland counts what is in chests, barrels, minecarts, shulker boxes, inventories and ender chests, including containers from mods. Search for diamonds, for example, and you see every place with its coordinates and contents. From there you jump to the map.

The first time this takes a few minutes in large worlds. After that Headland only reads what has changed since.

### Pictures from Minecraft

The pictures of the items belong to Mojang, so Headland does not ship them. It downloads the latest version of the game from Mojang once and draws the pictures from it on your machine. This happens by itself, also when a new version comes out. For items from mods Headland uses the files of the mods on your server.

- Where a picture is missing, the name is shown.
- Without signing in, Headland shows none of these pictures. The public page only has names.
- Under **Administration › Settings** you turn the pictures off. Headland then deletes the downloaded game as well.
- If your machine has no internet, copy the file `versions/26.4.1/26.4.1.jar` from the folder of your Minecraft launcher to `data/cache/bilder/` and restart Headland. Use the latest version you have there.

## Whitelist

Who may join? Under **Whitelist** each person is listed with what you want to know: how they got onto the list, when they were last there and when they drop off by themselves. The switch at the top turns the whitelist on and off. Whatever somebody enters in the game or in the console is picked up by Headland on its own.

- **At the door** everyone waits who wants to come in: requests from the [public page](#meeting-point-and-public-page), people who tried to join and are not on the list, and the waiting list. One click lets them in.
- **Add** takes one name or many at once, forever or until a date. You can also take over everyone from another server.
- **Open house** lets anyone in for a few hours. After that the list applies again by itself, and if you like, whoever came in that time stays on it.
- **History** shows who was added or removed, when and how.

You need the right **Players** at the server for this. Behind a proxy every server has its own whitelist.

### Keys

A key is a link like `panel.example.com/k/SUMMER-2026`. Whoever opens it and types their name from Minecraft is on the whitelist right away, without an account and without you doing anything. You send it, show the QR code or just tell the code. People also redeem it on the public page or on Discord with `/key`.

For every key you decide

- how often and until when it can be redeemed,
- for which of your servers it counts,
- how long the access lasts afterwards, for example a weekend,
- whether it is only for one particular name,
- which [kit](#game-master) and which commands there are on the first visit, for example for a rank. Only people who may use the console can add commands.

If there is a text under **Rules**, every person agrees to it when redeeming, on Discord it is part of the answer. Anyone who tries ten wrong codes has to wait an hour. If you delete a key, whoever has already redeemed it stays on the list.

### People who stay away too long

Under **Whitelist › Rules** you set after how many hours, days or weeks without a visit somebody drops off the list. For people who have never been there you can set a shorter time. Before you save, you see who it would hit right away.

- **Times when the server was off do not count.**
- **Exempt** are operators, everyone with **Always keep** and, if you like, regulars from a certain play time on.
- **Holidays:** With `!away 14` in the chat somebody keeps their place for 14 days, 90 at most.
- **Coming back without asking:** Whoever was removed for this simply joins again. On the first attempt Headland puts the person back on the list, on the second they are in.
- **Tell me beforehand** lets you know a few hours or days earlier who is about to be removed.

### Places, play time and invitations

These are under **Whitelist › Rules** as well:

- **Places:** This many people fit on the list. When it is full, whoever redeems a key goes on the **waiting list** and moves up as soon as a place is free. By hand you can add somebody beyond that.
- **Play time per day:** When it is up, the person is kicked until midnight. Ten minutes and one minute before, the chat says so. In the list you set something else for single people, operators are exempt.
- **Invite friends:** Players bring somebody along themselves with `!invite Emi`. You decide how many and from which play time on, and the list shows who invited whom.

### On a phone, tablet or console

Whoever plays with Bedrock through [Geyser](#mods-and-plugins) is on the list with a dot in front of the name, for example `.Emi`. Headland gets the matching ID from GeyserMC. If GeyserMC does not know the name yet, joining any server with Geyser once is enough.

## Game master

Here you step in without typing commands:

- **World:** Time of day, weather and difficulty with one click.
- **Give:** Items with their own name and enchantments, to everyone or to one person. Effects as well, for a while or endless.
- **Kits:** Bundles of items. You hand them out yourself, give them on the first visit or let players fetch them in the chat with `!kit name`, only every few hours if you like.
- **Scoreboard:** Leaderboards on the right of the screen, in the Tab list or above the head, for example time played, blocks mined or kilometres walked.

Headland takes items, effects and enchantments from the data of the Minecraft version your server runs. The numbers on the scoreboard come from Minecraft’s statistics and change when the server saves the world.

### Contests

Who catches the most fish in 30 minutes? Under **Game master › Contests** you pick one of 14 disciplines, for example hunting monsters, mining a certain block, racing in the water or flying with elytra. Headland keeps count, shows the standings on the right of the screen and the time in a bar at the top, and announces the best at the end.

- **Prizes** are [kits](#game-master), for the first three places and, if you like, for everyone with points. If there is a tie, both get the same prize. Anyone who is not there at the end gets it on the next visit.
- **Start right away** or on a date, also every week. The contest then also appears at the [meeting point](#meeting-point-and-public-page), and Headland reminds players beforehand.
- **If the server restarts in between**, it continues with the same standings. The clock keeps running meanwhile.
- The public page shows the contest that is running, with names only if you allow names there.

What counts is what happens from the beginning. Contests need Minecraft 1.13 or newer.

## Meeting point and public page

- **Events:** Building night, dragon fight or a move, once or every week. Headland reminds players in the chat an hour and 15 minutes ahead, shows the beginning large on screen and starts the server ten minutes earlier if you like.
- **Public page:** A page for your players at an address like `panel.example.com/s/survival`, without signing in. It shows the address to join, who is online, the next events with a link for the calendar and your own text. The map is added if you want, flat and in 3D. It does not show players, seed or beds there.
- **Requests:** Anyone who wants to join enters their player name on the page and answers your question. If you accept, the person is on the [whitelist](#whitelist) right away. Anyone who already has a [key](#keys) redeems it there as well.
- **Preview:** When you send the link in Discord or WhatsApp, it shows how many are playing right now and the address to join.
- **Modpack for players:** For a server with mods, the page offers what your players need. If it runs a modpack from the catalogue, the page leads to exactly that version. Otherwise Headland packs the mods that belong on the client, for the Modrinth launcher, Prism and ATLauncher. When something changes, the new version is available under the same link.

Whether names, only a number or nothing about the players appears there depends on **Settings › Server**, as with the [status page](operations.md#status-page-and-badges).

## Chat, announcements and polls

Under **Chat** you follow what players write and answer from the panel. In the game your name appears with `[Panel]` in front. Everyone who sees the server may read along, everyone with the right **Players** may write.

- **Announcement:** In the chat, large in the middle, above the hotbar or as a bar at the top that visibly runs down. With your own colours and gradients, to everyone or to one person. A preview shows what it looks like in the game. The same announcement is available as a step in [tasks](#tasks).
- **Polls:** One question and up to six answers. People vote in the chat with the number in front of the answer. The result then appears in the game and in the panel.
- **Chat commands:** When somebody writes `!discord`, for example, the server answers or runs a command. Headland fills in `{player}`, `{players}` and `{server}`.

Announcements need Minecraft 1.13 or newer. Free colours are available from 1.16, before that Headland takes the closest of the 16 fixed colours.

## Look back

**Look back** tells you what happened on the server in one year: hours played, who was there and who was new, the busiest day, the longest visit and the longest streak. It adds the numbers from Minecraft’s own statistics. **Save as image** gives you a card to share.

Only visits that Headland itself has seen are counted.

## Console and logs

The console follows in real time. Tab completes commands, the arrow keys bring back old ones, and at the top you filter for warnings, errors and chat.

**Quick commands** are buttons above the input. Each one runs several commands in a row, for example making it day and ending the rain. You create them right there.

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

Under **Files** you open, change, move and unpack everything in the server’s folder. If you like, Headland shows settings of plugins and mods [as a form](#settings-as-a-form). **History** shows earlier versions of a file from your backups and what has changed.

For many files, use SFTP. An administrator turns it on under **Administration › Settings**. The server shows you the access details under **Files**. Your name and password from Headland apply, or an SSH key you add under **Account**. You only see the servers you may manage, including those on other nodes.

## Databases

Some plugins keep their data in MariaDB. Create a database under **Databases** and copy address, name and password into the plugin’s settings. MariaDB only starts with the first database and cannot be reached from outside.

You can load an SQL file from another server there, and download every database as well. Every backup of the server contains its databases.

## Tasks

A task consists of a time or an event and any number of steps, for example every night at four: make a backup, warn five minutes ahead, restart.

- **When:** daily, weekly, every few hours, at a fixed interval, with your own cron expression, or when something happens: the server starts, stops, crashes or lags, somebody comes or goes, nobody is there any more.
- **Steps:** run a command, write to players, make an [announcement](#chat-announcements-and-polls), wait, make a backup, restart, stop, start, notify, update mods and plugins, after a [test in a copy](#mods-and-plugins) if you like.

## Text in the server list and note

Under **Settings › Game** you design the two lines players see in their server list, with colours, a gradient and centred text. The preview shows them as in the game. Under **Settings › Server** you leave a **note** for everyone who helps. It appears on the server’s page.

## Performance

Headland measures ticks, CPU and memory every ten seconds and keeps the values for 30 days.

- **What slows it down?** watches the server for half a minute and shows which plugin, which mod or which part of the game takes the most time.
- **Suggestions** name settings and mods that help this very server, and apply them with a click.
- **Generate the world in advance** creates new chunks ahead of time, with the plugin or mod Chunky. After that it no longer lags when somebody starts exploring. Headland installs Chunky itself and restarts the server for it. The progress is at the top of the server’s pages, and you can pause it there. After a restart Headland carries on by itself.
- **Disk space** shows what worlds, backups, plugins and logs take up, and clears away old logs and crash reports.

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
