# Domain und HTTPS

Mit einer Domain erreichst du Headland von überall, und dein Passwort geht verschlüsselt durchs Netz. Welcher Weg passt, hängt davon ab, was auf deinem Rechner schon läuft.

| Deine Lage                                | Der passende Weg                              |
| ----------------------------------------- | --------------------------------------------- |
| Auf dem Rechner läuft noch kein Webserver | [Mitgeliefertes Caddy](#mitgeliefertes-caddy) |
| Du hast schon einen Webserver             | [Eigener Webserver](#eigener-webserver)       |
| Du willst nichts nach außen öffnen        | [SSH-Tunnel](#ssh-tunnel)                     |

Für die ersten beiden Wege brauchst du eine Domain wie `panel.example.com` mit einem A- oder AAAA-Eintrag auf deinen Rechner.

Deine Minecraft-Server brauchen kein HTTPS. Für sie zählt nur die Adresse des Rechners und der Port. Willst du auch dafür eine Domain, leg einen eigenen Eintrag wie `mc.example.com` an. Bei Cloudflare muss die Wolke daneben grau sein, der Proxy dort leitet keine Minecraft-Verbindungen weiter.

## Mitgeliefertes Caddy

Caddy läuft als zweiter Container mit, holt das Zertifikat und erneuert es. Die Ports 80 und 443 müssen frei sein.

```sh
sudo bash /opt/headland/install.sh --domain panel.example.com
```

Von Hand trägst du das in die [`.env`](env.md) ein und startest mit `docker compose up -d`:

```ini
DOMAIN=panel.example.com
COMPOSE_PROFILES=caddy
TRUST_PROXY=1
```

Die Zertifikate liegen im Ordner `caddy` neben der `compose.yaml`.

## Eigener Webserver

Leite deine Domain auf `http://127.0.0.1:8080` weiter und trag das in die [`.env`](env.md) ein:

```ini
DOMAIN=panel.example.com
TRUST_PROXY=1
```

Dein Webserver muss drei Dinge können. In den Beispielen ist das schon drin:

- **WebSocket** weiterleiten, darüber kommt die Konsole
- **Große Uploads** durchlassen, Welten und Backups haben oft mehrere Gigabyte
- **Hostnamen, Adresse des Besuchers und Protokoll** weitergeben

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

Du brauchst Apache ab 2.4.47 mit den Modulen `ssl`, `proxy`, `proxy_http` und `headers`.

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

### Traefik, Nginx Proxy Manager und andere in Docker

Läuft dein Webserver selbst in einem Container, erreicht er `127.0.0.1` des Rechners nicht. Bring beide in ein gemeinsames Netz. Heißt das Netz deines Webservers `proxy`, legst du neben die `compose.yaml` eine `compose.override.yaml`:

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

Nach `docker compose up -d` leitest du die Domain auf `http://headland:8080` weiter. Beim Nginx Proxy Manager schaltest du dazu **Websockets Support** ein.

## SSH-Tunnel

Ohne Domain ist Headland nur auf dem Rechner selbst offen. Von deinem Computer aus holst du es dir über SSH:

```sh
ssh -L 8080:127.0.0.1:8080 emi@dein-server
```

Solange das Fenster offen ist, erreichst du Headland unter `http://127.0.0.1:8080`. Das geht auch mit dem Terminal von Windows.

## Prüfen, ob es klappt

```sh
curl https://panel.example.com/healthz
```

Kommt `{"ok":true}` zurück, ist die Verbindung in Ordnung.

| Was passiert                                            | Woran es liegt                                                                                                             |
| ------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| Fehler 502                                              | Headland läuft nicht, oder dein Webserver erreicht es nicht. `sudo headland status` zeigt den Zustand.                     |
| Der Browser warnt vor dem Zertifikat                    | Die Domain zeigt noch nicht auf den Rechner, oder Port 80 ist von außen zu. Den Verlauf zeigt `docker compose logs caddy`. |
| Die Seite lädt, aber die Konsole bleibt leer            | Dein Webserver leitet WebSocket nicht weiter. Vergleich ihn mit den Beispielen oben.                                       |
| Uploads brechen mit Fehler 413 ab                       | Dein Webserver begrenzt die Größe, bei Nginx mit `client_max_body_size`.                                                   |
| „Zu viele Versuche“, obwohl du dich nicht vertippt hast | `TRUST_PROXY` steht auf `0`. Headland hält dann alle Besucher für denselben.                                               |
