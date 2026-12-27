# Domain and HTTPS

With a domain you reach Headland from anywhere, and your password travels encrypted. Which way suits you depends on what already runs on your machine.

| Your situation                            | The right way                               |
| ----------------------------------------- | ------------------------------------------- |
| There is no web server on the machine yet | [Bundled Caddy](#bundled-caddy)             |
| You already have a web server             | [Your own web server](#your-own-web-server) |
| You do not want to open anything          | [SSH tunnel](#ssh-tunnel)                   |

For the first two you need a domain such as `panel.example.com` with an A or AAAA record pointing to your machine.

Your Minecraft servers do not need HTTPS. For them only the address of the machine and the port count. If you want a domain for them too, create a separate record such as `mc.example.com`. At Cloudflare the cloud next to it has to be grey, the proxy there does not forward Minecraft connections.

## Bundled Caddy

Caddy runs as a second container, fetches the certificate and renews it. Ports 80 and 443 have to be free.

```sh
sudo bash /opt/headland/install.sh --domain panel.example.com
```

By hand, enter this in [`.env`](env.md) and start with `docker compose up -d`:

```ini
DOMAIN=panel.example.com
COMPOSE_PROFILES=caddy
TRUST_PROXY=1
```

The certificates are in the `caddy` folder next to `compose.yaml`.

## Your own web server

Forward your domain to `http://127.0.0.1:8080` and enter this in [`.env`](env.md):

```ini
DOMAIN=panel.example.com
TRUST_PROXY=1
```

Your web server has to do three things. The examples already include them:

- forward **WebSocket**, the console comes through it
- let **large uploads** through, worlds and backups are often several gigabytes
- pass on the **host name, the visitor’s address and the protocol**

### Caddy

```
panel.example.com {
	reverse_proxy 127.0.0.1:8080
}
```

### Nginx

```nginx
map $http_upgrade $connection_upgrade {
  default upgrade;
  '' close;
}

server {
  listen 443 ssl;
  listen [::]:443 ssl;
  server_name panel.example.com;

  ssl_certificate /etc/letsencrypt/live/panel.example.com/fullchain.pem;
  ssl_certificate_key /etc/letsencrypt/live/panel.example.com/privkey.pem;

  client_max_body_size 0;

  location / {
    proxy_pass http://127.0.0.1:8080;
    proxy_http_version 1.1;
    proxy_request_buffering off;
    proxy_read_timeout 1h;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection $connection_upgrade;
    proxy_set_header Host $http_host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
  }
}
```

### Apache

You need Apache 2.4.47 or newer with the modules `ssl`, `proxy`, `proxy_http` and `headers`.

```apache
<VirtualHost *:443>
  ServerName panel.example.com

  SSLEngine on
  SSLCertificateFile /etc/letsencrypt/live/panel.example.com/fullchain.pem
  SSLCertificateKeyFile /etc/letsencrypt/live/panel.example.com/privkey.pem

  ProxyPreserveHost On
  ProxyTimeout 3600
  LimitRequestBody 0
  RequestHeader set X-Forwarded-Proto "https"
  ProxyPass / http://127.0.0.1:8080/ upgrade=websocket
  ProxyPassReverse / http://127.0.0.1:8080/
</VirtualHost>
```

### Traefik, Nginx Proxy Manager and others in Docker

If your web server runs in a container itself, it cannot reach `127.0.0.1` of the machine. Bring both into a shared network. If the network of your web server is called `proxy`, put a `compose.override.yaml` next to `compose.yaml`:

```yaml
services:
  headland:
    networks:
      - default
      - proxy

networks:
  proxy:
    external: true
```

After `docker compose up -d`, forward the domain to `http://headland:8080`. In Nginx Proxy Manager, also turn on **Websockets Support**.

## SSH tunnel

Without a domain, Headland is only open on the machine itself. From your computer you get to it over SSH:

```sh
ssh -L 8080:127.0.0.1:8080 emi@your-server
```

As long as the window is open, you reach Headland at `http://127.0.0.1:8080`. This also works with the terminal on Windows.

## Checking that it works

```sh
curl https://panel.example.com/healthz
```

If `{"ok":true}` comes back, the connection is fine.

| What happens                                  | What is behind it                                                                                                 |
| --------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| Error 502                                     | Headland is not running, or your web server does not reach it. `sudo headland status` shows the state.            |
| The browser warns about the certificate       | The domain does not point to the machine yet, or port 80 is closed from outside. See `docker compose logs caddy`. |
| The page loads but the console stays empty    | Your web server does not forward WebSocket. Compare it with the examples above.                                   |
| Uploads stop with error 413                   | Your web server limits the size, Nginx with `client_max_body_size`.                                               |
| “Too many attempts” although you made no typo | `TRUST_PROXY` is `0`. Headland then takes all visitors for the same one.                                          |
