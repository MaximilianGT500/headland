# Nodes

A node is another machine with Docker. You manage its servers in the same interface, but they run there. If the main machine fails, they keep running.

- [Adding a node](#adding-a-node)
- [Only the panel](#only-the-panel)
- [Moving a server](#moving-a-server)
- [How the machines talk to each other](#how-the-machines-talk-to-each-other)
- [Updating](#updating)
- [Removing](#removing)
- [When something does not work](#when-something-does-not-work)

## Adding a node

1. Open **Administration › Nodes** and click **Add node**.
2. Give the machine a name and enter its address. If your players reach it differently, enter that address as well.
3. Click **Next**. Headland shows one command for Linux and one for Windows that already contain the key. You only see it this once.
4. Run the command on the other machine, on Linux in the terminal, on Windows in PowerShell. It looks like this:

   ```sh
   curl -fsSL https://panel.example.com/install.sh | sudo bash -s -- --node KEY --port 8081 --from https://panel.example.com
   ```

5. Keep port `8081` open in the node’s firewall for the address of your panel, and only for that.

Script and program come from your own panel, so the node always has the same version. The script waits until the panel has made contact, and after a few seconds the node shows **Connected** there. When you create a server, you can now choose where it should run, or leave it to Headland. Location, maintenance and a memory limit are set under [Administration](administration.md#machines-and-servers).

The other machine has to reach the panel for this. If you opened it under `localhost`, enter the address it has in your network in the window. If that is not possible, copy the Headland folder to the machine and run the script there:

```sh
sudo bash install.sh --node KEY --port 8081
```

With Docker Compose by hand, these lines in [`.env`](env.md#node) on the node are enough:

```ini
NODE_KEY=the-key-from-headland-goes-here
APP_BIND=0.0.0.0
APP_PORT=8081
SFTP_BIND=127.0.0.1
```

## Only the panel

If no Minecraft servers should run on the main machine at all, choose **Only the panel** during setup. Later you do it under **Administration › Nodes**: open the main machine, click **Edit** and turn off **Minecraft servers on this machine**. If there are still some on it, move them first.

The machine then only needs the roughly 140 MB for Headland itself, and new servers are only created on nodes. With [`PANEL_ONLY`](env.md#only-the-panel) in the `.env` you also take away its access to Docker entirely, the installation script does that by itself.

## Moving a server

Open the server and choose **Move** in the menu. Worlds, settings, backups, tasks and permissions come along. If the server is running, Headland stops it and starts it again in the new place. If its port is already taken there, it gets a new one.

The server only disappears from the old place once everything has arrived in the new one. If the move breaks off, it stays where it was.

## How the machines talk to each other

- The main machine connects to the node, never the other way round. Only the node needs an open port for this.
- The connection is encrypted with TLS, the key takes the place of a certificate. Without it, nobody gets to the node or its data.
- Accounts and permissions only exist on the main machine. Worlds and backups are where the server runs.
- [Databases](servers.md#databases) run on each machine. A server reaches the ones on its own node.
- If the main machine is gone, servers and tasks on the node keep running. You can manage them again once it is back.

## Updating

All machines should have the same version. If one differs, **Administration › Status** says so. Update the panel first and then the nodes, with one command on each machine:

```sh
sudo headland update
```

If a node has its program from the panel, it also gets the new version from there. On Windows, open `install.cmd` in its folder and choose **Rebuild and start**.

## Removing

Open the machine under **Administration › Nodes**. With **Remove**, Headland forgets the node. Its servers stay on the machine and keep running, only the permissions for them are lost. If you want to stop everything there, run `sudo headland uninstall` on the node afterwards.

## When something does not work

| What it says                        | What is behind it                                                                                                                                         |
| ----------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| “The machine does not answer”       | The port is closed in the node’s firewall or at your provider.                                                                                            |
| “Nothing answers at this address”   | Headland is not running there, or the port is wrong. `sudo headland status` on the node shows both.                                                       |
| “The key does not match”            | Open the machine under **Administration › Nodes**, create a new key in the menu, enter it there as `NODE_KEY` and apply it with `sudo headland env`.      |
| “No Headland node is running there” | Another program answers on that port, or `NODE_KEY` is missing in the `.env` there.                                                                       |
| The script cannot reach the panel   | The address after `--from` is only valid on the main machine, or the panel only listens on `127.0.0.1`. Change the access in the menu of `sudo headland`. |

If players cannot reach a server on the node, its own port is usually closed. That one has to be open for everyone, not just for the main machine.
