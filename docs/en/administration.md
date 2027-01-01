# Administration

Under **Administration** you look after machines, people and the appearance. Administrators see it, and so does everyone whose role opens a part of it.

- [The situation at a glance](#the-situation-at-a-glance)
- [Machines and servers](#machines-and-servers)
- [People](#people)
- [Permissions per server](#permissions-per-server)
- [Roles](#roles)
- [Own servers with a quota](#own-servers-with-a-quota)
- [Passkeys](#passkeys)
- [Signing in with Discord, GitHub, Google or your own service](#signing-in-with-discord-github-google-or-your-own-service)
- [Requiring a second factor](#requiring-a-second-factor)
- [Discord](#discord)
- [AI for the console](#ai-for-the-console)
- [Brand, themes and sign-in](#brand-themes-and-sign-in)
- [Notices](#notices)

## The situation at a glance

**Administration › Status** first names what needs you, the worst at the top:

- Docker or a node does not respond, or the versions do not match
- Disk space or memory is running low
- A server has crashed
- People play on a server, but it has not been backed up for a week. Headland checks this for servers on the main machine
- Backups are only on the same machine, a channel does not accept messages, or the AI does not answer
- Somebody in the administration has no second factor, or the page runs without HTTPS
- There is a new version

Below that are all machines with CPU, memory, disk space and how reachable they were in the last 30 days. **Add node** adds another one. [How it works](nodes.md#adding-a-node)

## Machines and servers

Click a machine to see the history of its load, its servers and its details. Under **Edit** you set:

| Setting             | Effect                                                                                      |
| ------------------- | ------------------------------------------------------------------------------------------- |
| Name and location   | What the machine is called everywhere, the main machine included                            |
| Memory for servers  | Headland does not assign more there by itself. By hand you still can                        |
| Accepts new servers | Off means that automatic selection and people with a quota skip this machine                |
| Maintenance         | Without the right for nodes, people can only look at their servers there. They keep running |

The main machine also has **Minecraft servers on this machine** there. Turned off, [only the panel](nodes.md#only-the-panel) runs on it.

**Administration › Servers** lists all servers on all machines. There you start, stop and lock several at once and decide who a server belongs to. A **locked** server stops and cannot be started again until you release it, not even by a task or a player who joins.

## People

Under **Administration › People** you create an account for somebody or send a link that works once. Click a person to see their rights, their devices and:

- **New password:** Headland creates a link. It is valid for one day and works once, the person chooses the password.
- **Reset the second factor**, if the phone is gone and the recovery codes are missing too
- **Sign out everywhere**
- **Block account:** Sign-in, API keys and SFTP stop working. Servers and rights are kept.

Everybody sees their own devices under **Account** and can sign them out there.

## Permissions per server

For each server you give one level:

| Level    | Allows                                                               |
| -------- | -------------------------------------------------------------------- |
| Watch    | seeing state, players, map and measurements                          |
| Moderate | also starting and stopping, reading the console and handling players |
| Manage   | everything at this server except deleting it                         |

If a level is not quite enough, add **individual rights**: starting and stopping, console, players, mods and plugins, worlds, files, databases, backups, tasks or settings. That way somebody can only watch and still make backups.

Anyone who may change files or enter commands can give themselves more rights in the game. Only give these two to people you trust.

Commands in tasks, buttons, macros, replies and rewards can only be changed by people who may also use the console. With **tasks** or **settings** alone, everything else works.

## Roles

A role opens parts of the administration or all servers at once. Only administrators can create and change them.

| Right         | Opens                                                                 |
| ------------- | --------------------------------------------------------------------- |
| Create server | New servers without limits, on any machine. Also copying and deleting |
| Nodes         | Adding, changing and pausing machines, locking and moving servers     |
| People        | Inviting, changing and blocking                                       |
| Appearance    | Brand, themes, sign-in, status page and notices                       |
| Settings      | Address, keys, notifications, offsite backup and SFTP                 |
| Activity log  | Who changed what and when                                             |

Nobody can give more rights than they have, and nobody can change an account that may do more than their own. The owner of a server can only be chosen by its owner or by people who manage it and may create servers. The server checks this on every request.

## Own servers with a quota

With **Create own servers**, somebody may create servers without being an administrator. You decide how many and how much memory they get in total. Headland picks the machine with the most free memory and assigns the port.

Whoever owns a server may do everything there and can delete it. If the person is deleted, the server stays and belongs to nobody.

## Passkeys

A passkey signs you in with your device's fingerprint, face or PIN, without a password and without a code. You add one or more under **Account › Passkeys**. It counts as a second factor.

Browsers only allow passkeys on a domain with [HTTPS](https.md) or on `localhost`, not over an IP address. A passkey belongs to the domain where you created it. If you move to another one, you need a new passkey.

## Signing in with Discord, GitHub, Google or your own service

Under **Administration › Sign-in** you let people in with an account they already have:

1. Click **Add service** and choose Discord, GitHub, Google or OpenID Connect, for example for Authentik, Keycloak or Pocket ID.
2. Create an application at that service. The dialog links to the right place and shows the address to enter there. It looks like this: `https://panel.example.com/api/session/back/discord`.
3. Enter the client ID and the client secret. OpenID Connect also needs the address of the issuer.

The sign-in page then has another button. You decide who may enter:

| Allow new accounts | Effect                                                                                             |
| ------------------ | -------------------------------------------------------------------------------------------------- |
| Off                | Only people who already have an account here and connect it under **Account › Connected accounts** |
| On                 | Anyone with an account there. They get the role and quota you set, otherwise no rights             |

With Discord, GitHub and Google, “anyone” really means anyone. With a [quota](#own-servers-with-a-quota), new people can create their own servers right away.

Headland only asks for what it needs to recognise people: the ID and the name. If an account has a second factor, Headland asks for it here too. The address for the service is built from the address in the browser. If Headland runs behind a web server, that server has to send `X-Forwarded-Proto`, [as described here](https.md).

## Requiring a second factor

Under **Administration › Settings** you make the second factor mandatory, for the administration or for everyone. Anyone without one sets it up at the next sign-in and cannot continue before that. Signing in with a [passkey](#passkeys) already meets it. API keys keep working, SFTP only works again afterwards.

You have to set it up for yourself first.

## Discord

A bot of your own connects your servers with your Discord. The chat runs in both directions, and anyone who wants to know who is playing types `/status`.

1. Create an application with **New Application** in the [Discord Developer Portal](https://discord.com/developers/applications). Its name will be the name of the bot.
2. Open **Bot** there and click **Reset Token**. Discord shows the token only once.
3. Enter it in Headland under **Administration › Discord**. Headland takes care of allowing the bot to read messages.
4. Click **Invite bot** and pick your Discord server.
5. With **Connect server** you decide which Minecraft server belongs in which channel.

For each connected server you decide on:

- **Chat in both directions.** In the channel the bot writes with the name and head of the player, in the game `[Discord]` and the name from there come first.
- **Messages**, for example joins, deaths, advancements, crashes, events and requests to join. Requests and people [at the door](servers.md#whitelist) come with buttons to accept them.
- **Status message:** A message that Headland always keeps up to date: whether the server is running, who is playing, the address and the next event.
- **Roles** that may start, stop and accept requests, and roles for the console. Without a selection nobody may.
- **Roles that put themselves on the whitelist.** Whoever has one types `/join` and their name from Minecraft. If somebody loses the role or leaves the Discord server, Headland takes the entry back within an hour. Each person has one place this way. If they enter another name later, the old one is dropped.

| Command                                     | For whom                         |
| ------------------------------------------- | -------------------------------- |
| `/status`, `/dates`, `/key`                 | Everyone in the channel          |
| `/join`                                     | Roles that may add themselves    |
| `/start`, `/stop`, `/restart`, `/whitelist` | Roles that may control it        |
| `/command`                                  | Roles with access to the console |

Discord shows the commands in the language each person has set there. Whatever somebody does from Discord appears under **Administration › Activity log** with the name and “(Discord)” after it.

- The bot contacts Discord by itself. Headland does not need an address that can be reached from outside for this.
- A role on Discord is enough to control a server. Keep an eye on who may hand it out there.
- The chat and the messages send player names and texts to Discord. Tell your players that the channel reads along.

## AI for the console

If you connect an AI, it helps in the console: it reads the log, explains errors in simple words and suggests how to fix them. What it can do there is described under [Asking the AI](servers.md#asking-the-ai).

1. Open **Administration › AI** and click **Connect AI**.
2. Choose the provider and enter your key. The link below it leads to where you create one.
3. Headland checks the key and loads the models that work with it. One is already selected, you can take another.

| Provider                                     | What you need                                                                                                                |
| -------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| Claude, GPT, Gemini, Mistral, DeepSeek, Groq | An API key of the provider. A subscription for its chat is usually not enough, you pay by usage.                             |
| OpenRouter                                   | One key for many models of different providers                                                                               |
| Ollama                                       | Nothing but a machine with enough memory. Everything stays with you                                                          |
| Your own address                             | A service that answers like OpenAI under `/chat/completions`, for example LM Studio or vLLM. The model has to support tools. |

If several are connected, the first one answers. If it fails, the next one steps in, and **Status** says why. Below that you set who may ask and how often per day, and see how much was asked.

Ollama on Linux needs one setting so that it answers the container. Run `sudo systemctl edit ollama`, enter this and restart the service:

```ini
[Service]
Environment="OLLAMA_HOST=172.17.0.1"
```

That is the address of the machine in Docker’s network, Ollama cannot be reached from outside this way. With Docker Desktop nothing is needed. Take a model that knows tools, otherwise it cannot look things up itself.

### What the provider gets to see

The question, the log since the last start, the list of mods and plugins and the files the AI opens to take a look. Before that, Headland takes out the chat and replaces player names, IP addresses, email addresses, passwords and keys with placeholders. It never gets files that only contain keys, such as `.env` or `forwarding.secret`. Free text can still contain something that only a person recognises as private. If nothing should leave the house, use Ollama.

## Brand, themes and sign-in

Under **Administration › Appearance** you turn Headland into your own page:

- **Brand:** Name, logo, browser icon, accent colour, corners and links such as a legal notice or Discord. If your colour is too faint in a theme, Headland adjusts its brightness.
- **Themes:** There are 26. Some only change the colours, others also shape, font and background, for example **Nether** with a lava lake or **Sketchbook** on squared paper. You set the starting point for everyone and whether each person may choose under **Account**. Text size always stays free.
- **Custom themes:** With **Build a theme** you mix colours, shape, font and background yourself. Headland works out text and lines so that everything stays readable. After that everyone can choose them, up to 24.
- **Sign-in:** Five designs with your own texts. The background is a landscape your browser draws from a seed, or your own image.
- **Status page:** Heading and text for `/status`
- **Custom CSS** for everything else. If you break something with it, open `https://panel.example.com/?schlicht` and it stays out.

Moving backgrounds stand still if your device asks for less motion. Under **Account** you can switch them off completely with **Moving background**, then they need no power.

Logo, icon and image can be fetched without signing in, because the sign-in page shows them.

## Notices

Under **Administration › Notices** you announce maintenance or report an outage: after signing in, on the sign-in page or on the status page, right away or at a certain time.
