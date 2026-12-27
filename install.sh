#!/usr/bin/env bash
set -Eeuo pipefail

REPO="MaximilianGT500/headland"
IMAGE="ghcr.io/maximiliangt500/headland"
REF="${HEADLAND_REF:-main}"
RAW="${HEADLAND_RAW:-https://raw.githubusercontent.com/$REPO/$REF}"
ARCHIVE="${HEADLAND_ARCHIVE:-https://github.com/$REPO/archive/$REF.tar.gz}"
BIN="${HEADLAND_BIN:-/usr/local/bin/headland}"
LOG="${HEADLAND_LOG:-/var/log/headland-install.log}"
DIR="${HEADLAND_DIR:-}"
SOURCE=""
FROM=""
ROLE=""
ACCESS=""
DOMAIN=""
PROXY=""
PORT=""
BIND=""
SFTP=""
RANGE=""
NODE=""
TIMEZONE=""
CLOCK=""
LANGUAGE="de"
LANGUAGE_GIVEN=0
SPEECH="de"
YES=0
MODE="install"
WARNINGS=0
REPLACING=""
CHANGING=0
DOCKER_STATE=""
ASKING=0
FANCY=0
TERMINAL=""
COLUMNS_NOW=80
DRAWN=0
KEY=""
PICKED=""
ASKED=0
M_VALUES=()
M_LABELS=()
M_HINTS=()

bold=""
dim=""
green=""
yellow=""
red=""
reset=""
if [ -t 1 ]; then
  bold=$'\033[1m'
  dim=$'\033[2m'
  green=$'\033[32m'
  yellow=$'\033[33m'
  red=$'\033[31m'
  reset=$'\033[0m'
fi

speak() {
  LANGUAGE="$1"
  if [ "$1" = "de" ]; then SPEECH="de"; else SPEECH="en"; fi
}

guess_language() {
  local locale="${LC_ALL:-${LC_MESSAGES:-${LANG:-}}}"
  locale="${locale%%[_.@]*}"
  case "$locale" in
    en | fr | es | it | nl | pl | pt) speak "$locale" ;;
    "" | C | POSIX | de) speak de ;;
    *) speak en ;;
  esac
}

read_letters() {
  local letter="ü" known
  if [ "${#letter}" -eq 1 ]; then return 0; fi
  known="$(locale -a 2>/dev/null | tr '[:upper:]' '[:lower:]' | tr '\n' ' ' || true)"
  case " $known " in *" c.utf8 "* | *" c.utf-8 "*) export LC_ALL=C.UTF-8 ;; esac
}

pick() {
  if [ "$SPEECH" = "en" ] && [ $# -gt 1 ]; then printf '%s' "$2"; else printf '%s' "$1"; fi
}

log() {
  if [ -w "$LOG" ]; then printf '%s\n' "$@" | sed 's/\x1b\[[0-9;]*m//g' >>"$LOG"; fi
}
say() {
  local text
  text="$(pick "$@")"
  printf '%s\n' "$text"
  log "$text"
}
step() {
  local text
  text="$(pick "$@")"
  printf '\n%s%s%s\n' "$bold" "$text" "$reset"
  log "" "== $text"
}
ok() {
  local text
  text="$(pick "$@")"
  printf '%s✓%s %s\n' "$green" "$reset" "$text"
  log "✓ $text"
}
warn() {
  local text
  text="$(pick "$@")"
  WARNINGS=$((WARNINGS + 1))
  printf '%s!%s %s\n' "$yellow" "$reset" "$text"
  log "! $text"
}
fail() {
  local text
  text="$(pick "$@")"
  printf '%s%s%s %s\n' "$red" "$(pick "Fehler:" "Error:")" "$reset" "$text" >&2
  log "$(pick "Fehler:" "Error:") $text"
  exit 1
}

on_error() {
  local code="$1" line="$2"
  trap - ERR
  printf '\n%s%s%s\n' "$red" "$(pick "Das hat nicht geklappt" "That did not work")" "$reset ($(pick "Zeile" "line") $line, Code $code)." >&2
  if [ -s "$LOG" ]; then
    printf '%s\n' "$(pick "Die letzten Zeilen aus $LOG:" "The last lines of $LOG:")" >&2
    tail -n 15 "$LOG" | sed 's/^/  /' >&2
  fi
  printf '%s https://github.com/%s/issues\n' "$(pick "Kommst du nicht weiter, melde dich unter" "If you get stuck, open an issue at")" "$REPO" >&2
  exit "$code"
}
trap 'on_error $? $LINENO' ERR

on_stop() {
  trap - INT ERR
  unhush
  printf '\n'
  if [ "$CHANGING" -eq 1 ]; then
    say "Abgebrochen. Ruf das Skript noch einmal auf, dann macht es weiter." "Cancelled. Run the script again and it carries on."
  else
    say "Abgebrochen, es wurde nichts verändert." "Cancelled, nothing was changed."
  fi
  exit 130
}
trap on_stop INT

usage() {
  if [ "$SPEECH" = "en" ]; then
    cat <<TEXT
Install, change or update Headland

  curl -fsSL ${RAW}/install.sh | sudo bash
  curl -fsSL ${RAW}/install.sh | sudo bash -s -- [options]

Without options the script asks what it needs to know. If Headland is already
installed, it shows a menu instead.

Options:
  --role <role>      What runs on this machine:
                       all     the panel and Minecraft servers (default)
                       panel   only the panel, servers run on nodes
                       node    only Minecraft servers, needs --node
  --node <key>       Key of this node, the panel shows it under Nodes
  --from <address>   Address of the panel, the node then gets its program
                     from there instead of from GitHub
  --access <kind>    How the panel is reached:
                       domain  through a domain, Caddy takes care of HTTPS
                       own     through your own web server or a tunnel
                       lan     by everyone in the home network, without HTTPS
                       local   only from this machine (default)
  --domain <name>    Domain for HTTPS, for example panel.example.com
  --proxy <kind>     Who takes care of HTTPS: caddy or own
  --port <port>      Port on this machine (default 8080, for a node 8081)
  --bind <address>   Address the port listens on
  --ports <range>    Ports for Minecraft servers (default 25565-25664)
  --zone <name>      Time zone for schedules, for example Europe/Berlin
  --lang <code>      Language of Headland: de, en, fr, es, it, nl, pl or pt
                     This script itself speaks German and English
  --dir <folder>     Installation folder (default /opt/headland, or the folder
                     of the installation the script sits in)
  --update           Update an existing installation
  --menu             Show the menu of an existing installation
  --check            Only check whether the machine is suitable, change nothing
  --yes              Ask nothing, use the defaults
  --help             This help

If the script sits in the source code of Headland, it builds the image there.
The log is in ${LOG}.
TEXT
  else
    cat <<TEXT
Headland installieren, ändern oder aktualisieren

  curl -fsSL ${RAW}/install.sh | sudo bash
  curl -fsSL ${RAW}/install.sh | sudo bash -s -- [Optionen]

Ohne Optionen fragt das Skript, was es wissen muss. Ist Headland schon
eingerichtet, zeigt es stattdessen ein Menü.

Optionen:
  --role <rolle>     Was auf diesem Rechner läuft:
                       all     Panel und Minecraft-Server (Standard)
                       panel   nur das Panel, die Server laufen auf Nodes
                       node    nur Minecraft-Server, braucht --node
  --node <schlüssel> Schlüssel dieses Nodes, das Panel zeigt ihn unter Nodes
  --from <adresse>   Adresse des Panels, dann holt sich der Node das Programm
                     von dort statt von GitHub
  --access <art>     Wie das Panel erreichbar ist:
                       domain  über eine Domain, Caddy übernimmt HTTPS
                       own     über deinen eigenen Webserver oder einen Tunnel
                       lan     für alle im Heimnetz, ohne HTTPS
                       local   nur von diesem Rechner aus (Standard)
  --domain <name>    Domain für HTTPS, zum Beispiel panel.example.com
  --proxy <art>      Wer HTTPS übernimmt: caddy oder own
  --port <port>      Port auf diesem Rechner (Standard 8080, als Node 8081)
  --bind <adresse>   Adresse, an der der Port lauscht
  --ports <bereich>  Ports für Minecraft-Server (Standard 25565-25664)
  --zone <name>      Zeitzone für Zeitpläne, zum Beispiel Europe/Berlin
  --lang <kürzel>    Sprache von Headland: de, en, fr, es, it, nl, pl oder pt
                     Das Skript selbst spricht Deutsch und Englisch
  --dir <ordner>     Installationsordner (Standard /opt/headland, oder der Ordner
                     der Installation, in der das Skript liegt)
  --update           Eine bestehende Installation aktualisieren
  --menu             Das Menü einer bestehenden Installation zeigen
  --check            Nur prüfen, ob der Rechner passt, nichts verändern
  --yes              Keine Rückfragen, Standardwerte nehmen
  --help             Diese Hilfe

Liegt das Skript im Quellcode von Headland, baut es das Image dort selbst.
Das Protokoll steht in ${LOG}.
TEXT
  fi
}

value_of() {
  [ "$2" -ge 2 ] || fail "Nach $1 fehlt ein Wert." "A value is missing after $1."
}

guess_language
read_letters
while [ $# -gt 0 ]; do
  case "$1" in
    --zone)
      value_of "$1" $#
      TIMEZONE="$2"
      shift
      ;;
    --lang)
      value_of "$1" $#
      case "$2" in
        de | en | fr | es | it | nl | pl | pt) speak "$2" ;;
        *) fail "Headland spricht de, en, fr, es, it, nl, pl und pt, aber nicht $2." "Headland speaks de, en, fr, es, it, nl, pl and pt, but not $2." ;;
      esac
      LANGUAGE_GIVEN=1
      shift
      ;;
    --role)
      value_of "$1" $#
      ROLE="$2"
      shift
      ;;
    --access)
      value_of "$1" $#
      ACCESS="$2"
      shift
      ;;
    --domain)
      value_of "$1" $#
      DOMAIN="$2"
      shift
      ;;
    --proxy)
      value_of "$1" $#
      PROXY="$2"
      shift
      ;;
    --port)
      value_of "$1" $#
      PORT="$2"
      shift
      ;;
    --ports)
      value_of "$1" $#
      RANGE="$2"
      shift
      ;;
    --bind)
      value_of "$1" $#
      BIND="$2"
      shift
      ;;
    --node)
      value_of "$1" $#
      NODE="$2"
      shift
      ;;
    --from)
      value_of "$1" $#
      FROM="${2%/}"
      shift
      ;;
    --dir)
      value_of "$1" $#
      DIR="${2%/}"
      shift
      ;;
    --update) MODE="update" ;;
    --menu) MODE="menu" ;;
    --check) MODE="check" ;;
    --yes | -y) YES=1 ;;
    --help | -h)
      usage
      exit 0
      ;;
    *) fail "Die Option $1 gibt es nicht. Alle Optionen zeigt --help." "There is no option $1. All options are listed by --help." ;;
  esac
  shift
done

GIVEN="$ROLE$ACCESS$DOMAIN$PROXY$PORT$BIND$NODE$RANGE$FROM$TIMEZONE"
KNOWN_ROLE="$ROLE$NODE"
KNOWN_ACCESS="$ACCESS$PROXY$DOMAIN"
KNOWN_DOMAIN="$DOMAIN"
KNOWN_KEY="$NODE"

key_looks_right() { [[ $1 =~ ^[A-Za-z0-9_-]{32,}$ ]]; }

check_options() {
  case "$ROLE" in
    "" | all | panel | node) ;;
    *) fail "Für --role gibt es all, panel und node." "--role takes all, panel or node." ;;
  esac
  case "$ACCESS" in
    "" | domain | own | lan | local) ;;
    *) fail "Für --access gibt es domain, own, lan und local." "--access takes domain, own, lan or local." ;;
  esac
  case "$PROXY" in
    "" | caddy | own) ;;
    *) fail "Für --proxy gibt es caddy und own." "--proxy takes caddy or own." ;;
  esac
  if [ -n "$NODE" ]; then
    key_looks_right "$NODE" || fail "Der Schlüssel hinter --node ist nicht vollständig. Kopier ihn noch einmal aus Headland, unter Nodes." \
      "The key after --node is incomplete. Copy it from Headland again, under Nodes."
    [ -z "$DOMAIN$PROXY$ACCESS" ] || fail "Ein Node braucht keine Domain. Headland erreicht ihn über seine Adresse und den Port." \
      "A node does not need a domain. Headland reaches it through its address and the port."
    case "$ROLE" in
      "" | node) ROLE="node" ;;
      *) fail "--node gehört zu --role node, nicht zu --role $ROLE." "--node belongs to --role node, not to --role $ROLE." ;;
    esac
  fi
  if [ -n "$FROM" ]; then
    [[ $FROM =~ ^https?://[^/[:space:]]+$ ]] || fail "Hinter --from steht die Adresse des Panels, zum Beispiel https://panel.example.com." \
      "--from takes the address of the panel, for example https://panel.example.com."
  fi
  if [ -n "$PROXY" ] && [ -z "$DOMAIN" ]; then
    fail "Zu --proxy gehört eine Domain, zum Beispiel --domain panel.example.com." "--proxy needs a domain, for example --domain panel.example.com."
  fi
  case "$ACCESS:$PROXY" in
    :caddy) ACCESS="domain" ;;
    :own) ACCESS="own" ;;
    domain:own | own:caddy | lan:?* | local:?*) fail "--access $ACCESS und --proxy $PROXY passen nicht zusammen." "--access $ACCESS and --proxy $PROXY do not fit together." ;;
  esac
  case "$ACCESS" in
    domain | own) [ -n "$DOMAIN" ] || fail "Zu --access $ACCESS gehört eine Domain, zum Beispiel --domain panel.example.com." \
      "--access $ACCESS needs a domain, for example --domain panel.example.com." ;;
    lan | local) [ -z "$DOMAIN" ] || fail "Mit --access $ACCESS braucht Headland keine Domain." "With --access $ACCESS Headland does not need a domain." ;;
  esac
  if [ -n "$DOMAIN" ]; then
    DOMAIN="$(plain_domain "$DOMAIN")"
    domain_problem "$DOMAIN" >/dev/null || fail "$(domain_problem "$DOMAIN" || true)"
  fi
  if [ -n "$RANGE" ]; then range_problem "$RANGE" >/dev/null || fail "$(range_problem "$RANGE" || true)"; fi
  if [ -n "$TIMEZONE" ]; then zone_problem "$TIMEZONE" >/dev/null || fail "$(zone_problem "$TIMEZONE" || true)"; fi
  if [ -n "$PORT" ]; then number_problem "$PORT" >/dev/null || fail "$(number_problem "$PORT" || true)"; fi
  if [ -n "$BIND" ]; then
    [[ $BIND =~ ^[0-9a-fA-F.:]+$ ]] || fail "Mit --bind gibst du eine IP-Adresse an, zum Beispiel 0.0.0.0." "--bind takes an IP address, for example 0.0.0.0."
  fi
}

plain_domain() {
  local text="$1"
  text="${text#https://}"
  text="${text#http://}"
  text="${text%%/*}"
  printf '%s' "$text" | tr '[:upper:]' '[:lower:]'
}

domain_problem() {
  if [[ $1 =~ ^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$ ]] && ! [[ $1 =~ ^[0-9.]+$ ]]; then return 0; fi
  pick "Die Domain ${1:-?} ist ungültig. Sie sieht so aus: panel.example.com. Umlaute trägst du in der Schreibweise xn-- ein." \
    "The domain ${1:-?} is not valid. It looks like this: panel.example.com. Enter special characters in the xn-- notation."
  return 1
}

number_problem() {
  if [[ $1 =~ ^[0-9]{1,5}$ ]] && [ "$1" -ge 1 ] && [ "$1" -le 65535 ]; then return 0; fi
  pick "Der Port muss zwischen 1 und 65535 liegen." "The port has to be between 1 and 65535."
  return 1
}

port_problem() {
  number_problem "$1" || return 1
  if [ "$1" != "$(env_get APP_PORT)" ] && [ "$1" != "$(env_get SFTP_PORT)" ] && port_busy "$1"; then
    pick "Port $1 ist schon belegt." "Port $1 is already in use."
    return 1
  fi
}

range_problem() {
  local first last
  if [[ $1 =~ ^([0-9]{1,5})-([0-9]{1,5})$ ]]; then
    first="${BASH_REMATCH[1]}"
    last="${BASH_REMATCH[2]}"
    if [ "$first" -ge 1024 ] && [ "$last" -le 65535 ] && [ "$first" -le "$last" ]; then return 0; fi
  fi
  pick "Der Bereich sieht so aus: 25565-25664. Er liegt zwischen 1024 und 65535." "The range looks like this: 25565-25664. It lies between 1024 and 65535."
  return 1
}

key_problem() {
  if key_looks_right "$1"; then return 0; fi
  pick "Der Schlüssel ist nicht vollständig. Kopier ihn noch einmal." "The key is incomplete. Copy it again."
  return 1
}

zone_problem() {
  if [[ $1 =~ ^[A-Za-z]+(/[A-Za-z0-9_+-]+)*$ ]] && { [ ! -d /usr/share/zoneinfo ] || [ -f "/usr/share/zoneinfo/$1" ]; }; then return 0; fi
  pick "Diese Zeitzone kennt der Rechner nicht. Sie sieht so aus: Europe/Berlin." "The machine does not know this time zone. It looks like this: Europe/Berlin."
  return 1
}

open_screen() {
  if [ "$YES" -eq 1 ] || ! (: </dev/tty) 2>/dev/null; then return 0; fi
  exec 3<>/dev/tty
  ASKING=1
  case "${TERM:-dumb}" in dumb | unknown) return 0 ;; esac
  FANCY=1
  hush
}

hush() {
  if [ "$FANCY" -eq 0 ]; then return 0; fi
  if [ -z "$TERMINAL" ]; then TERMINAL="$(stty -g <&3 2>/dev/null || true)"; fi
  stty -echo -icanon min 1 time 0 <&3 2>/dev/null || true
}
unhush() {
  if [ "$FANCY" -eq 0 ]; then return 0; fi
  stty "${TERMINAL:-sane}" <&3 2>/dev/null || true
  printf '\033[?25h' >&3
}

can_ask() { [ "$ASKING" -eq 1 ]; }

measure() {
  local size
  size="$(stty size <&3 2>/dev/null || true)"
  size="${size##* }"
  if [[ $size =~ ^[0-9]+$ ]] && [ "$size" -ge 40 ]; then COLUMNS_NOW="$size"; else COLUMNS_NOW=80; fi
}

fit() {
  local text="$1" room=$((COLUMNS_NOW - ${2:-0} - 1))
  if [ "${#text}" -gt "$room" ]; then text="${text:0:$((room - 1))}…"; fi
  printf '%s' "$text"
}

line() {
  printf '\r%s\033[K\n' "$1" >&3
  DRAWN=$((DRAWN + 1))
}

rewind() {
  if [ "$DRAWN" -gt 0 ]; then printf '\033[%dA\r' "$DRAWN" >&3; fi
  DRAWN=0
}

erase() {
  rewind
  printf '\033[J\033[?25h' >&3
}

key() {
  local more=""
  IFS= read -rsn1 -u 3 KEY || on_stop
  case "$KEY" in
    "" | $'\r') KEY="enter" ;;
    $'\177' | $'\b') KEY="backspace" ;;
    $'\025') KEY="clear" ;;
    $'\t') KEY="down" ;;
    $'\033')
      KEY="esc"
      if IFS= read -rsn1 -t 0.05 -u 3 more; then
        KEY="other"
        if [ "$more" = "[" ] || [ "$more" = "O" ]; then
          IFS= read -rsn1 -t 0.05 -u 3 more || more=""
          case "$more" in
            A) KEY="up" ;;
            B) KEY="down" ;;
            D) KEY="esc" ;;
            [0-9]) while IFS= read -rsn1 -t 0.05 -u 3 more && [ "$more" != "~" ]; do :; done ;;
          esac
        fi
      fi
      ;;
  esac
}

on_hold() { [[ ${M_VALUES[$1]} == !* ]]; }

draw_menu() {
  local title="$1" at="$2" flat="$3" foot="$4" index label hint wide=0 mark
  rewind
  line ""
  line "${bold}$(fit "$title")${reset}"
  line ""
  if [ "$flat" -eq 1 ]; then
    for label in "${M_LABELS[@]}"; do if [ "${#label}" -gt "$wide" ]; then wide="${#label}"; fi; done
  fi
  for index in "${!M_VALUES[@]}"; do
    label="${M_LABELS[$index]}"
    hint="${M_HINTS[$index]}"
    if [ "$index" -eq "$at" ]; then mark="${green}●${reset} ${bold}"; elif on_hold "$index"; then mark="${dim}○ "; else mark="○ "; fi
    if [ "$flat" -eq 1 ]; then
      line "  $mark$label${reset}$(printf '%*s' $((wide - ${#label} + 2)) '')${dim}$(fit "$hint" $((wide + 8)))${reset}"
    else
      line "  $mark$(fit "$label" 4)${reset}"
      if [ -n "$hint" ]; then line "    ${dim}$(fit "$hint" 4)${reset}"; fi
    fi
  done
  line ""
  line "${dim}$(fit "$foot")${reset}"
}

menu() {
  local title="$1" current="$2" flat="$3" at=0 index row value label foot answer
  shift 3
  M_VALUES=()
  M_LABELS=()
  M_HINTS=()
  for row in "$@"; do
    value="${row%%|*}"
    row="${row#*|}"
    label="${row%%|*}"
    M_VALUES+=("$value")
    M_LABELS+=("$label")
    if [ "$label" = "$row" ]; then M_HINTS+=(""); else M_HINTS+=("${row#*|}"); fi
  done
  for index in "${!M_VALUES[@]}"; do if [ "${M_VALUES[$index]}" = "$current" ]; then at="$index"; fi; done
  while on_hold "$at"; do at=$(((at + 1) % ${#M_VALUES[@]})); done
  if [ "$FANCY" -eq 0 ]; then
    printf '\n%s\n' "$title" >&3
    for index in "${!M_VALUES[@]}"; do
      printf '  %d  %s%s\n' $((index + 1)) "${M_LABELS[$index]}" "${M_HINTS[$index]:+  (${M_HINTS[$index]})}" >&3
    done
    while :; do
      printf '%s [%d] ' "$(pick "Nummer, 0 geht zurück:" "Number, 0 goes back:")" $((at + 1)) >&3
      IFS= read -r -u 3 answer || on_stop
      answer="${answer:-$((at + 1))}"
      if [ "$answer" = "0" ]; then return 1; fi
      if [[ $answer =~ ^[0-9]+$ ]] && [ "$answer" -le "${#M_VALUES[@]}" ] && ! on_hold $((answer - 1)); then
        PICKED="${M_VALUES[$((answer - 1))]}"
        return 0
      fi
    done
  fi
  measure
  DRAWN=0
  printf '\033[?25l' >&3
  foot="$(pick "↑ ↓ auswählen   Enter weiter   Esc zurück" "↑ ↓ choose   Enter continue   Esc back")"
  while :; do
    draw_menu "$title" "$at" "$flat" "$foot"
    key
    case "$KEY" in
      up | k) while :; do
        at=$(((at + ${#M_VALUES[@]} - 1) % ${#M_VALUES[@]}))
        on_hold "$at" || break
      done ;;
      down | j) while :; do
        at=$(((at + 1) % ${#M_VALUES[@]}))
        on_hold "$at" || break
      done ;;
      [1-9])
        if [ "$KEY" -le "${#M_VALUES[@]}" ] && ! on_hold $((KEY - 1)); then at=$((KEY - 1)); fi
        ;;
      enter)
        erase
        PICKED="${M_VALUES[$at]}"
        return 0
        ;;
      esc | backspace)
        erase
        return 1
        ;;
    esac
  done
}

trim() {
  local text="$1"
  text="${text#"${text%%[![:space:]]*}"}"
  printf '%s' "${text%"${text##*[![:space:]]}"}"
}

prompt() {
  local title="$1" hint="$2" value="$3" check="${4:-}" clean="${5:-trim}" problem="" shown
  if [ "$FANCY" -eq 0 ]; then
    printf '\n%s\n' "$title" >&3
    if [ -n "$hint" ]; then printf '%s\n' "$hint" >&3; fi
    while :; do
      printf '%s ' "$(pick "Eingabe" "Input")${value:+ [$value]}:" >&3
      IFS= read -r -u 3 shown || on_stop
      shown="$("$clean" "$(trim "${shown:-$value}")")"
      if [ -z "$check" ] || problem="$("$check" "$shown")"; then
        PICKED="$shown"
        return 0
      fi
      printf '%s\n' "$problem" >&3
    done
  fi
  measure
  DRAWN=0
  while :; do
    if ! IFS= read -r -t 0 -u 3; then
      rewind
      line ""
      line "${bold}$(fit "$title")${reset}"
      if [ -n "$hint" ]; then line "${dim}$(fit "$hint")${reset}"; fi
      line ""
      shown="$value"
      if [ "${#shown}" -gt $((COLUMNS_NOW - 8)) ]; then shown="…${shown: -$((COLUMNS_NOW - 9))}"; fi
      line "  ${green}›${reset} $shown${dim}▏${reset}"
      line ""
      if [ -n "$problem" ]; then line "${red}$(fit "$problem")${reset}"; else line "${dim}$(fit "$(pick "Enter weiter   Esc zurück" "Enter continue   Esc back")")${reset}"; fi
      printf '\033[?25l' >&3
    fi
    key
    case "$KEY" in
      enter)
        value="$("$clean" "$(trim "$value")")"
        if [ -z "$check" ] || problem="$("$check" "$value")"; then
          erase
          PICKED="$value"
          return 0
        fi
        ;;
      esc)
        erase
        return 1
        ;;
      backspace) value="${value%?}" problem="" ;;
      clear) value="" problem="" ;;
      up | down | other) ;;
      *) value+="$KEY" problem="" ;;
    esac
  done
}

answered() {
  local label value
  label="$1"
  value="$2"
  ASKED=1
  printf '%s✓%s %s  %s%s%s\n' "$green" "$reset" "$label" "$dim" "$value" "$reset" >&3
  log "✓ $label  $value"
}

walk() {
  local -a trail=()
  local at=0
  while [ "$at" -lt $# ]; do
    ASKED=0
    if "${@:$((at + 1)):1}"; then
      if [ "$ASKED" -eq 1 ]; then trail+=("$at"); fi
      at=$((at + 1))
    elif [ "${#trail[@]}" -gt 0 ]; then
      at="${trail[${#trail[@]} - 1]}"
      unset "trail[${#trail[@]}-1]"
      if [ "$FANCY" -eq 1 ]; then printf '\033[1A\r\033[J' >&3; fi
    fi
  done
}

confirm() {
  can_ask || return 1
  menu "$(pick "$1" "$2")" "no" 0 "yes|$(pick "$3" "$4")" "no|$(pick "Abbrechen" "Cancel")" || return 1
  [ "$PICKED" = "yes" ]
}

clean_last() { tail -n 1 "$LOG" 2>/dev/null | tr -d '\r' | sed 's/\x1b\[[0-9;?]*[A-Za-z]//g' | cut -c 1-200 || true; }

progress() {
  local text="$1 … $2 s" more=""
  if [ ! -t 1 ]; then return 0; fi
  if [ "$FANCY" -eq 1 ]; then
    measure
    more="$(clean_last)"
    if [ $((COLUMNS_NOW - ${#text} - 6)) -gt 20 ]; then more="$(fit "$more" $((${#text} + 4)))"; else more=""; fi
  fi
  printf '\r\033[K%s%s' "$text" "${more:+  $dim$more$reset}"
}
progress_end() {
  if [ -t 1 ]; then printf '\r\033[K'; fi
}

task() {
  local label pid seconds=0
  label="$(pick "$1" "$2")"
  shift 2
  log "" "\$ $*"
  "$@" >>"$LOG" 2>&1 3>&- &
  pid=$!
  while kill -0 "$pid" 2>/dev/null; do
    progress "$label" "$seconds"
    sleep 1
    seconds=$((seconds + 1))
  done
  progress_end
  if wait "$pid"; then
    ok "$label"
  else
    printf '%s✗%s %s\n' "$red" "$reset" "$label"
    log "✗ $label"
    return 1
  fi
}

compose() { (cd "$DIR" && docker compose "$@"); }

env_get() {
  if [ -f "$DIR/.env" ]; then sed -n "s/^$1=//p" "$DIR/.env" | tail -n 1; fi
}

env_set() {
  local key="$1" value="$2" file="$DIR/.env"
  if grep -q "^${key}=" "$file"; then
    sed -i "s|^${key}=.*|${key}=${value}|" "$file"
  elif grep -q "^# ${key}=" "$file"; then
    sed -i "0,/^# ${key}=.*/s|^# ${key}=.*|${key}=${value}|" "$file"
  else
    if [ -s "$file" ] && [ -n "$(tail -c 1 "$file")" ]; then printf '\n' >>"$file"; fi
    printf '%s=%s\n' "$key" "$value" >>"$file"
  fi
}

env_unset() { sed -i "s|^$1=|# $1=|" "$DIR/.env"; }

has_caddy() {
  case ",$(env_get COMPOSE_PROFILES)," in
    *",caddy,"*) return 0 ;;
    *) return 1 ;;
  esac
}

installed() { [ -f "$DIR/compose.yaml" ] && [ -f "$DIR/.env" ]; }
is_node() { [ "$ROLE" = "node" ] || { [ -z "$ROLE" ] && [ -n "$(env_get NODE_KEY)" ]; }; }
from_panel() { [ -n "$FROM" ]; }

older() { [ "$1" != "$2" ] && [ "$(printf '%s\n%s\n' "$1" "$2" | sort -V | sed -n 1p)" = "$1" ]; }

existing_dir() {
  local path="$1"
  while [ ! -d "$path" ]; do path="$(dirname "$path")"; done
  printf '%s' "$path"
}

port_busy() {
  if command -v ss >/dev/null 2>&1; then
    ss -ltnH 2>/dev/null | awk -v port="$1" '{ n = split($4, part, ":"); if (part[n] == port) found = 1 } END { exit !found }'
  else
    (exec 4<>"/dev/tcp/127.0.0.1/$1") 2>/dev/null
  fi
}

free_port() {
  local port="$1"
  while port_busy "$port"; do
    port=$((port + 1))
    [ "$port" -lt "$(($1 + 100))" ] || return 1
  done
  printf '%s' "$port"
}

addresses() { hostname -I 2>/dev/null | tr ' ' '\n' | grep -Ev '^(172\.(1[6-9]|2[0-9]|3[01])\.|fe80|$)' || true; }
own_address() { addresses | awk '/\./ && !four { four = $0 } !any { any = $0 } END { print four ? four : any }'; }

look_around() {
  local script="${BASH_SOURCE[0]:-}" dir
  [ -n "$script" ] && [ -f "$script" ] || return 0
  dir="$(cd "$(dirname "$script")" && pwd)"
  grep -q "image: $IMAGE" "$dir/compose.yaml" 2>/dev/null || return 0
  if [ -f "$dir/Dockerfile" ] && [ -d "$dir/server" ]; then SOURCE="$dir"; fi
  DIR="${DIR:-$dir}"
}

init_log() {
  mkdir -p "$(dirname "$LOG")"
  touch "$LOG"
  chmod 600 "$LOG"
  log "" "==== $(date '+%Y-%m-%d %H:%M:%S') install.sh ${MODE} ===="
}

look_at_docker() {
  if ! command -v docker >/dev/null 2>&1; then
    DOCKER_STATE="missing"
  elif ! docker info >/dev/null 2>&1; then
    DOCKER_STATE="stopped"
  else
    DOCKER_STATE="ready"
  fi
}

check_system() {
  step "Rechner prüfen" "Checking the machine"
  [ "$(uname -s)" = "Linux" ] || fail \
    "Dieses Skript läuft nur unter Linux. Unter Windows nimmst du install.ps1, für macOS steht der Weg in der Anleitung." \
    "This script only runs on Linux. Use install.ps1 on Windows, the guide explains the way on macOS."
  local arch os memory target free need=2048 room=10240
  if [ "$ROLE" = "panel" ]; then
    need=512
    room=2048
  fi
  arch="$(uname -m)"
  case "$arch" in
    x86_64 | amd64 | aarch64 | arm64) ;;
    *) fail "Für $arch gibt es kein Image, nur für amd64 und arm64." "There is no image for $arch, only for amd64 and arm64." ;;
  esac
  os="$(sed -n 's/^PRETTY_NAME=//p' /etc/os-release 2>/dev/null | tr -d '"' || true)"
  ok "${os:-Linux}, $arch"
  memory="$(awk '/MemAvailable/ { printf "%d", $2 / 1024 }' /proc/meminfo 2>/dev/null || echo 0)"
  target="$(existing_dir "$DIR")"
  free="$(df -Pm "$target" 2>/dev/null | awk 'NR == 2 { print $4 }' || echo 0)"
  if [ "${memory:-0}" -lt "$need" ]; then
    warn "Nur ${memory:-0} MB Arbeitsspeicher sind frei. Headland braucht etwa 140 MB, ein kleiner Minecraft-Server dazu 2 GB." \
      "Only ${memory:-0} MB of memory are free. Headland needs about 140 MB, a small Minecraft server another 2 GB."
  fi
  if [ "${free:-0}" -lt "$room" ]; then
    warn "Unter $target sind nur ${free:-0} MB frei. Images, Welten und Backups brauchen meist mehr als 10 GB." \
      "Only ${free:-0} MB are free under $target. Images, worlds and backups usually need more than 10 GB."
  fi
  if [ "${memory:-0}" -ge "$need" ] && [ "${free:-0}" -ge "$room" ]; then
    ok "$memory MB Arbeitsspeicher und $((free / 1024)) GB Speicherplatz frei" "$memory MB of memory and $((free / 1024)) GB of disk space free"
  fi
  look_at_docker
  case "$DOCKER_STATE" in
    ready) ok "Docker $(docker version --format '{{.Server.Version}}' 2>/dev/null || echo '?')" ;;
    stopped) warn "Docker ist installiert, läuft aber gerade nicht" "Docker is installed but not running right now" ;;
    missing) ok "Docker fehlt noch, das Skript richtet es ein" "Docker is still missing, the script sets it up" ;;
  esac
}

ensure_docker() {
  if [ -z "$DOCKER_STATE" ]; then look_at_docker; fi
  if [ "$DOCKER_STATE" = "missing" ]; then
    task "Docker installieren" "Installing Docker" sh -c 'curl -fsSL https://get.docker.com | sh' ||
      fail "Docker ließ sich nicht installieren. Mehr steht in $LOG." "Docker could not be installed. See $LOG for details."
    look_at_docker
  fi
  if [ "$DOCKER_STATE" != "ready" ]; then
    systemctl enable --now docker >/dev/null 2>&1 || service docker start >/dev/null 2>&1 || true
    sleep 2
    docker info >/dev/null 2>&1 || fail "Docker ist installiert, läuft aber nicht. Prüf es mit: systemctl status docker" \
      "Docker is installed but not running. Check it with: systemctl status docker"
    DOCKER_STATE="ready"
  fi
  local version api
  api="$(docker version --format '{{.Server.APIVersion}}' 2>/dev/null || true)"
  if [ -n "$api" ] && older "$api" "1.44"; then
    fail "Docker ist zu alt. Headland braucht mindestens Docker 25." "Docker is too old. Headland needs at least Docker 25."
  fi
  version="$(docker compose version --short 2>/dev/null | sed 's/^v//; s/[-+].*//' || true)"
  [ -n "$version" ] || fail \
    "Docker Compose fehlt. Installiere das Paket docker-compose-plugin, unter Ubuntu heißt es auch docker-compose-v2." \
    "Docker Compose is missing. Install the package docker-compose-plugin, on Ubuntu also called docker-compose-v2."
  if older "$version" "2.24.0"; then
    fail "Docker Compose $version ist zu alt, Headland braucht mindestens 2.24. Aktualisiere das Paket docker-compose-plugin." \
      "Docker Compose $version is too old, Headland needs at least 2.24. Update the package docker-compose-plugin."
  fi
}

check_registry() {
  case "$(curl -sS -o /dev/null -w '%{http_code}' --max-time 15 https://registry-1.docker.io/v2/ 2>/dev/null || true)" in
    200 | 401) ;;
    *) warn "Docker Hub ist gerade nicht erreichbar. Von dort kommt das Java für deine Minecraft-Server." \
      "Docker Hub is not reachable right now. The Java for your Minecraft servers comes from there." ;;
  esac
}

dns_of() {
  local found own ip
  command -v getent >/dev/null 2>&1 || return 0
  found="$(getent ahosts "$1" 2>/dev/null | awk '{ print $1 }' | sort -u | tr '\n' ' ' || true)"
  if [ -z "$found" ]; then
    pick "zeigt noch auf keinen Rechner, leg einen A-Eintrag an" "does not point to any machine yet, create an A record"
    return 0
  fi
  own=" $(hostname -I 2>/dev/null || true) "
  for ip in $found; do
    case "$own" in *" $ip "*)
      pick "zeigt auf diesen Rechner" "points to this machine"
      return 0
      ;;
    esac
  done
  pick "zeigt auf ${found% }, hinter NAT ist das normal" "points to ${found% }, that is normal behind NAT"
}

web_ports() {
  local busy=""
  if has_caddy; then return 0; fi
  if port_busy 80; then busy="80"; fi
  if port_busy 443; then busy="${busy:+$busy $(pick und and) }443"; fi
  printf '%s' "$busy"
}

need_web_ports() {
  local busy
  [ "$ACCESS" = "domain" ] || return 0
  busy="$(web_ports)"
  [ -z "$busy" ] || fail "Port $busy ist schon belegt, Caddy braucht 80 und 443. Stopp den anderen Webserver oder nimm --access own." \
    "Port $busy is already in use, Caddy needs 80 and 443. Stop the other web server or use --access own."
}

role_name() {
  case "$1" in
    all) pick "Panel und Minecraft-Server" "Panel and Minecraft servers" ;;
    panel) pick "Nur das Panel" "Only the panel" ;;
    node) pick "Nur Minecraft-Server, als Node" "Only Minecraft servers, as a node" ;;
  esac
}

language_name() {
  case "$1" in
    de) printf 'Deutsch' ;; en) printf 'English' ;; fr) printf 'Français' ;; es) printf 'Español' ;;
    it) printf 'Italiano' ;; nl) printf 'Nederlands' ;; pl) printf 'Polski' ;; pt) printf 'Português' ;;
  esac
}

reach_of() {
  case "$ACCESS" in
    domain | own) printf 'https://%s' "$DOMAIN" ;;
    lan) printf 'http://%s:%s' "$(own_address || true)" "$PORT" ;;
    *) printf 'http://127.0.0.1:%s' "$PORT" ;;
  esac
}

access_name() {
  case "$ACCESS" in
    domain) pick "$(reach_of), Caddy holt das Zertifikat" "$(reach_of), Caddy gets the certificate" ;;
    own) pick "$(reach_of), über deinen Webserver" "$(reach_of), through your web server" ;;
    lan) pick "$(reach_of), im Heimnetz" "$(reach_of), in the home network" ;;
    *) pick "$(reach_of), nur von diesem Rechner" "$(reach_of), only from this machine" ;;
  esac
}

ask_language() {
  if [ "$LANGUAGE_GIVEN" -eq 1 ]; then return 0; fi
  menu "Sprache / Language" "$LANGUAGE" 0 "de|Deutsch" "en|English" "fr|Français" "es|Español" "it|Italiano" "nl|Nederlands" "pl|Polski" "pt|Português" || return 1
  speak "$PICKED"
  answered "$(pick Sprache Language)" "$(language_name "$LANGUAGE")"
}

ask_role() {
  if [ -n "$KNOWN_ROLE" ]; then return 0; fi
  local -a rows=(
    "all|$(role_name all)|$(pick "Alles auf einem Rechner. Weitere kannst du später dazunehmen." "Everything on one machine. You can add more later.")"
    "panel|$(role_name panel)|$(pick "Die Minecraft-Server laufen auf anderen Rechnern, den Nodes." "The Minecraft servers run on other machines, the nodes.")"
  )
  if [ ! -f "$DIR/data/headland.db" ]; then
    rows+=("node|$(role_name node)|$(pick "Das Panel läuft schon woanders und steuert diesen Rechner." "The panel already runs elsewhere and controls this machine.")")
  fi
  menu "$(pick "Was soll auf diesem Rechner laufen?" "What should run on this machine?")" "${ROLE:-all}" 0 "${rows[@]}" || return 1
  if [ "$ROLE" != "$PICKED" ]; then PORT=""; fi
  ROLE="$PICKED"
  answered "$(pick Rolle Role)" "$(role_name "$ROLE")"
}

ask_key() {
  if [ "$ROLE" != "node" ] || [ -n "$KNOWN_KEY" ]; then return 0; fi
  prompt "$(pick "Schlüssel dieses Nodes" "Key of this node")" \
    "$(pick "Im Panel unter Verwaltung › Nodes › Node hinzufügen, dann Von Hand." "In the panel under Administration › Nodes › Add node, then Manually.")" "$NODE" key_problem || return 1
  NODE="$PICKED"
  answered "$(pick Schlüssel Key)" "${NODE:0:4}…${NODE: -4}"
}

ask_access() {
  if [ "$ROLE" = "node" ] || [ -n "$KNOWN_ACCESS" ]; then return 0; fi
  local busy on=""
  busy="$(web_ports)"
  if [ -n "$busy" ]; then on="!"; fi
  menu "$(pick "Wie willst du das Panel erreichen?" "How do you want to reach the panel?")" "${ACCESS:-local}" 0 \
    "${on}domain|$(pick "Von überall über eine Domain" "From anywhere through a domain")|$(
      if [ -n "$busy" ]; then
        pick "Caddy bräuchte die Ports 80 und 443, belegt ist $busy." "Caddy would need ports 80 and 443, $busy is in use."
      else
        pick "Mit HTTPS. Caddy holt das Zertifikat, die Domain zeigt auf diesen Rechner." "With HTTPS. Caddy gets the certificate, the domain points to this machine."
      fi
    )" \
    "own|$(pick "Über meinen eigenen Webserver oder einen Tunnel" "Through my own web server or a tunnel")|$(pick "Nginx, Apache, Traefik oder Cloudflare leiten hierher weiter." "Nginx, Apache, Traefik or Cloudflare forward to this machine.")" \
    "lan|$(pick "Im Heimnetz" "In the home network")|$(pick "Ohne HTTPS. Nicht für einen Rechner, der offen im Internet steht." "Without HTTPS. Not for a machine that is open to the internet.")" \
    "local|$(pick "Nur von diesem Rechner aus" "Only from this machine")|$(pick "Von woanders kommst du über einen SSH-Tunnel hinein." "From elsewhere you get in through an SSH tunnel.")" || return 1
  ACCESS="$PICKED"
  case "$ACCESS" in lan | local) DOMAIN="" ;; esac
  answered "$(pick Zugang Access)" "$(case "$ACCESS" in
    domain) pick "Domain mit Caddy" "Domain with Caddy" ;;
    own) pick "Eigener Webserver" "Own web server" ;;
    lan) pick "Heimnetz" "Home network" ;;
    *) pick "Nur dieser Rechner" "Only this machine" ;;
  esac)"
}

ask_domain() {
  case "$ROLE:$ACCESS" in node:*) return 0 ;; *:domain | *:own) ;; *) return 0 ;; esac
  if [ -n "$KNOWN_DOMAIN" ]; then return 0; fi
  prompt "$(pick "Unter welcher Domain?" "Under which domain?")" "$(pick "Zum Beispiel panel.example.com, ohne https://" "For example panel.example.com, without https://")" \
    "$DOMAIN" domain_problem plain_domain || return 1
  DOMAIN="$PICKED"
  answered "Domain" "$DOMAIN $(dns_of "$DOMAIN")"
}

home_zone() {
  case "$LANGUAGE" in
    de) printf 'Europe/Berlin' ;; fr) printf 'Europe/Paris' ;; es) printf 'Europe/Madrid' ;; it) printf 'Europe/Rome' ;;
    nl) printf 'Europe/Amsterdam' ;; pl) printf 'Europe/Warsaw' ;; pt) printf 'America/Sao_Paulo' ;; *) printf '%s' "$TIMEZONE" ;;
  esac
}

ask_clock() {
  case "$TIMEZONE" in UTC | Etc/UTC | Etc/UCT) CLOCK="$TIMEZONE" ;; esac
  if [ -z "$CLOCK" ]; then return 0; fi
  if [ "$TIMEZONE" = "$CLOCK" ]; then TIMEZONE="$(home_zone)"; fi
  ask_zone || return 1
  answered "$(pick Zeitzone "Time zone")" "$TIMEZONE"
}

ask_port() {
  prompt "$(pick "Port des Panels auf diesem Rechner" "Port of the panel on this machine")" "" "$PORT" port_problem || return 1
  PORT="$PICKED"
}
ask_sftp() {
  prompt "$(pick "Port für SFTP" "Port for SFTP")" "$(pick "Für Programme wie FileZilla. Einschalten kannst du es später im Panel." "For programs like FileZilla. You can turn it on later in the panel.")" "$SFTP" port_problem || return 1
  SFTP="$PICKED"
}
ask_range() {
  prompt "$(pick "Ports für Minecraft-Server" "Ports for Minecraft servers")" "$(pick "Gib diesen Bereich in deiner Firewall und bei Bedarf im Router frei." "Open this range in your firewall and, if needed, in your router.")" "$RANGE" range_problem || return 1
  RANGE="$PICKED"
}
ask_zone() {
  prompt "$(pick "Zeitzone" "Time zone")" "$(pick "Danach richten sich Zeitpläne, Backups und Verlauf. Dieser Rechner steht auf $(clock_of)." "Schedules, backups and history follow it. This machine is set to $(clock_of).")" "$TIMEZONE" zone_problem || return 1
  TIMEZONE="$PICKED"
}
dir_problem() {
  if ! [[ $1 =~ ^/[A-Za-z0-9._/-]+$ ]]; then
    pick "Trag den ganzen Pfad ein, ohne Leerzeichen und Sonderzeichen, zum Beispiel /opt/headland." \
      "Enter the whole path without spaces or special characters, for example /opt/headland."
    return 1
  fi
  if [ -f "$1/compose.yaml" ]; then
    pick "Dort liegt schon eine Installation." "There is already an installation."
    return 1
  fi
}
ask_dir() {
  prompt "$(pick "Ordner für Headland" "Folder for Headland")" "$(pick "Dort liegen Welten, Backups und Einstellungen." "Worlds, backups and settings are kept there.")" "$DIR" dir_problem || return 1
  DIR="$PICKED"
}

clock_of() { cat /etc/timezone 2>/dev/null || date +%Z; }

guess_zone() {
  TIMEZONE="$(env_get TZ)"
  if [ -z "$TIMEZONE" ]; then TIMEZONE="$(cat /etc/timezone 2>/dev/null || timedatectl show -p Timezone --value 2>/dev/null || true)"; fi
  zone_problem "$TIMEZONE" >/dev/null || TIMEZONE="Europe/Berlin"
}

default_port() { if [ "$ROLE" = "node" ]; then printf '8081'; else printf '8080'; fi; }

fill_in() {
  ROLE="${ROLE:-all}"
  if [ "$ROLE" != "node" ]; then
    if [ -n "$DOMAIN" ] && [ -z "$ACCESS" ]; then if [ -z "$(web_ports)" ]; then ACCESS="domain"; else ACCESS="own"; fi; fi
    ACCESS="${ACCESS:-local}"
  fi
  if [ -z "$PORT" ]; then PORT="$(free_port "$(default_port)")" || PORT="$(default_port)"; fi
  if [ -z "$SFTP" ]; then SFTP="$(free_port 2022)" || SFTP=2022; fi
  RANGE="${RANGE:-25565-25664}"
  if [ -z "$TIMEZONE" ]; then guess_zone; fi
}

review() {
  local last="go"
  local -a rows
  while :; do
    fill_in
    rows=("go|$(pick "Loslegen" "Start")|$(if [ "$DOCKER_STATE" = "missing" ]; then pick "Docker wird dabei von get.docker.com eingerichtet" "Docker is set up from get.docker.com along the way"; fi)")
    rows+=("role|$(pick Rolle Role)|$(role_name "$ROLE")")
    if [ "$ROLE" = "node" ]; then
      rows+=("key|$(pick Schlüssel Key)|${NODE:0:4}…${NODE: -4}")
    else
      rows+=("access|$(pick Zugang Access)|$(access_name)")
    fi
    rows+=("port|Port|$PORT")
    if [ "$ROLE" != "node" ]; then rows+=("sftp|$(pick "Port für SFTP" "Port for SFTP")|$SFTP"); fi
    if [ "$ROLE" != "panel" ]; then rows+=("range|$(pick "Ports für Server" "Ports for servers")|$RANGE"); fi
    rows+=("zone|$(pick Zeitzone "Time zone")|$TIMEZONE")
    if [ -z "$SOURCE" ] && ! installed; then rows+=("dir|$(pick Ordner Folder)|$DIR"); fi
    menu "$(pick "Passt alles? Wähl eine Zeile, um sie zu ändern." "Is everything right? Choose a line to change it.")" "$last" 1 "${rows[@]}" || return 1
    last="$PICKED"
    case "$PICKED" in
      go) return 0 ;;
      role)
        again ask_role ask_key
        if [ "$ROLE" != "node" ] && [ -z "$ACCESS" ]; then again ask_access ask_domain; fi
        ;;
      key) again ask_key ;;
      access) again ask_access ask_domain ;;
      port) ask_port || true ;;
      sftp) ask_sftp || true ;;
      range) ask_range || true ;;
      zone) ask_zone || true ;;
      dir) ask_dir || true ;;
    esac
  done
}

again() {
  local question lines=0
  KNOWN_ROLE=""
  KNOWN_ACCESS=""
  KNOWN_DOMAIN=""
  KNOWN_KEY=""
  for question in "$@"; do
    ASKED=0
    "$question" || break
    lines=$((lines + ASKED))
  done
  if [ "$FANCY" -eq 1 ] && [ "$lines" -gt 0 ]; then printf '\033[%dA\r\033[J' "$lines" >&3; fi
  if [ "$ROLE" = "node" ] && [ -z "$NODE" ]; then again ask_key; fi
  case "$ACCESS" in domain | own) if [ "$ROLE" != "node" ] && [ -z "$DOMAIN" ]; then ACCESS="local"; fi ;; esac
}

questions() { walk ask_language ask_role ask_key ask_access ask_domain ask_clock review; }

download() {
  curl -fsSL --retry 3 --max-time 60 "$RAW/$1" -o "$2.neu" || fail "$1 ließ sich nicht von GitHub laden." "$1 could not be downloaded from GitHub."
  mv "$2.neu" "$2"
}

keep_own_compose() {
  local file="$DIR/compose.yaml" seen="$DIR/.compose.sha256"
  [ -f "$file" ] && [ -f "$seen" ] || return 0
  if ! (cd "$DIR" && sha256sum --status -c .compose.sha256); then
    cp "$file" "$DIR/compose.yaml.eigene"
    warn "Du hast die compose.yaml geändert. Deine Fassung liegt jetzt in compose.yaml.eigene. Eigene Anpassungen gehören in die compose.override.yaml, die fasst das Skript nicht an." \
      "You changed compose.yaml. Your version is now in compose.yaml.eigene. Your own changes belong in compose.override.yaml, the script does not touch that file."
  fi
}

ticket() { printf 'paket:%s' "${NODE:-$(env_get NODE_KEY)}" | sha256sum | cut -d ' ' -f 1; }

fetch_parcel() {
  local code target="$DIR/.paket"
  rm -rf "$target" "$target.tar.gz"
  code="$(curl -sS --retry 3 --connect-timeout 15 --max-time 600 -H "x-headland-node: $(ticket)" -o "$target.tar.gz" -w '%{http_code}' "$FROM/paket.tar.gz" 2>>"$LOG" || true)"
  case "$code" in
    200) ;;
    403) fail "Das Panel unter $FROM kennt diesen Schlüssel nicht. Leg dort einen neuen an, unter Nodes." "The panel at $FROM does not know this key. Create a new one there, under Nodes." ;;
    "" | 000) fail "Das Panel ist unter $FROM von hier aus nicht erreichbar." "The panel cannot be reached at $FROM from here." ;;
    *) fail "Das Panel unter $FROM gibt das Paket nicht heraus (HTTP $code). Läuft es ohne Container, nimm den Weg Von Hand." \
      "The panel at $FROM does not hand out the package (HTTP $code). If it runs without a container, use the way Manually." ;;
  esac
  mkdir -p "$target"
  tar -xzf "$target.tar.gz" -C "$target"
  rm -f "$target.tar.gz"
  ok "Programm vom Panel geladen" "Program loaded from the panel"
}

fetch_files() {
  local name
  if [ -n "$SOURCE" ]; then
    install -m 755 "$SOURCE/docker/headland-host" "$BIN"
  else
    mkdir -p "$DIR/docker"
    keep_own_compose
    if [ -d "$DIR/docker/Caddyfile" ]; then rmdir "$DIR/docker/Caddyfile" 2>/dev/null || true; fi
    if from_panel; then
      fetch_parcel
      for name in compose.yaml .env.example .env.en.example install.sh docker/Caddyfile; do cp "$DIR/.paket/$name" "$DIR/$name"; done
      install -m 755 "$DIR/.paket/docker/headland-host" "$BIN"
    else
      for name in compose.yaml .env.example .env.en.example install.sh docker/Caddyfile; do download "$name" "$DIR/$name"; done
      download docker/headland-host "$BIN"
    fi
    sed -i '/^    build: \.$/d' "$DIR/compose.yaml"
    (cd "$DIR" && sha256sum compose.yaml >.compose.sha256)
    chmod 755 "$DIR/install.sh"
  fi
  sed -i "s|^DIR=.*|DIR=\"\${HEADLAND_DIR:-$DIR}\"|" "$BIN"
  chmod 755 "$BIN"
}

write_env() {
  if [ ! -f "$DIR/.env" ]; then cp "$DIR/$(pick .env.example .env.en.example)" "$DIR/.env"; fi
  chmod 600 "$DIR/.env"
  env_set TZ "$TIMEZONE"
  env_set APP_PORT "$PORT"
  if [ -n "$SFTP" ]; then env_set SFTP_PORT "$SFTP"; fi
  if [ -n "$RANGE" ]; then env_set PORT_RANGE "$RANGE"; fi
  if [ "$ROLE" = "panel" ]; then
    env_set PANEL_ONLY 1
    env_set DOCKER_SOCKET /dev/null
  else
    env_unset PANEL_ONLY
    env_unset DOCKER_SOCKET
  fi
  if [ "$ROLE" = "node" ]; then
    env_set NODE_KEY "$NODE"
    env_set SFTP_BIND 127.0.0.1
    env_set APP_BIND "${BIND:-0.0.0.0}"
    if from_panel; then env_set HEADLAND_FROM "$FROM"; fi
    ok "Einstellungen in $DIR/.env" "Settings in $DIR/.env"
    return 0
  fi
  case "$ACCESS" in
    lan) env_set APP_BIND "${BIND:-0.0.0.0}" ;;
    *) env_set APP_BIND "${BIND:-127.0.0.1}" ;;
  esac
  case "$ACCESS" in
    domain | own)
      env_set DOMAIN "$DOMAIN"
      env_set TRUST_PROXY 1
      ;;
    *)
      env_set DOMAIN ""
      env_set TRUST_PROXY 0
      ;;
  esac
  if [ "$ACCESS" = "domain" ]; then env_set COMPOSE_PROFILES caddy; else env_unset COMPOSE_PROFILES; fi
  ok "Einstellungen in $DIR/.env" "Settings in $DIR/.env"
}

read_env() {
  local bind
  if [ -z "$ROLE" ]; then
    if [ -n "$(env_get NODE_KEY)" ]; then ROLE="node"; elif [ "$(env_get PANEL_ONLY)" = "1" ]; then ROLE="panel"; else ROLE="all"; fi
  fi
  NODE="${NODE:-$(env_get NODE_KEY)}"
  FROM="${FROM:-$(env_get HEADLAND_FROM)}"
  PORT="${PORT:-$(env_get APP_PORT)}"
  PORT="${PORT:-$(default_port)}"
  SFTP="${SFTP:-$(env_get SFTP_PORT)}"
  RANGE="${RANGE:-$(env_get PORT_RANGE)}"
  if [ -z "$TIMEZONE" ]; then guess_zone; fi
  if [ "$ROLE" = "node" ] || [ -n "$ACCESS" ]; then return 0; fi
  DOMAIN="${DOMAIN:-$(env_get DOMAIN)}"
  bind="$(env_get APP_BIND)"
  if [ -n "$DOMAIN" ]; then
    if has_caddy || [ "$PROXY" = "caddy" ]; then ACCESS="domain"; else ACCESS="own"; fi
  elif [ "${bind:-127.0.0.1}" = "127.0.0.1" ] || [ "$bind" = "::1" ]; then
    ACCESS="local"
  else
    ACCESS="lan"
    if [ "$bind" != "0.0.0.0" ]; then BIND="${BIND:-$bind}"; fi
  fi
}

get_caddy() {
  has_caddy || return 0
  task "Caddy laden" "Downloading Caddy" compose pull caddy && return 0
  docker image inspect caddy:2-alpine >/dev/null 2>&1 || fail "Caddy ließ sich nicht von Docker Hub laden. Mehr steht in $LOG." \
    "Caddy could not be downloaded from Docker Hub. See $LOG for details."
  warn "Caddy ließ sich nicht aktualisieren und läuft in der vorhandenen Fassung weiter." "Caddy could not be updated and keeps running in its current version."
}

newest_version() { curl -fsSL --max-time 15 "$RAW/package.json" 2>/dev/null | sed -n 's/^ *"version": "\([0-9.]*\)".*/\1/p' || true; }

build_folder() { docker build --pull --build-arg "VERSION=$1" -t "$IMAGE:$2" "$3" || docker build --build-arg "VERSION=$1" -t "$IMAGE:$2" "$3"; }

build_from_github() {
  local folder built=0
  folder="$(mktemp -d)"
  if curl -fsSL --retry 3 --max-time 300 "$ARCHIVE" | tar -xz -C "$folder" --strip-components=1; then
    build_folder "$1" "$2" "$folder" || built=1
  else
    built=1
  fi
  rm -rf "$folder"
  return "$built"
}

need_builder() {
  docker buildx version >/dev/null 2>&1 || fail \
    "Zum Bauen des Images fehlt Docker Buildx. Installiere das Paket docker-buildx-plugin, unter Ubuntu heißt es auch docker-buildx." \
    "Docker Buildx is missing, it builds the image. Install the package docker-buildx-plugin, on Ubuntu also called docker-buildx."
}

no_image() { fail "Das Image ließ sich nicht bauen. Mehr steht in $LOG." "The image could not be built. See $LOG for details."; }

get_image() {
  local tag version
  tag="$(env_get APP_TAG)"
  tag="${tag:-latest}"
  if [ -n "$SOURCE" ]; then
    need_builder
    task "Image bauen, beim ersten Mal dauert das ein paar Minuten" "Building the image, this takes a few minutes the first time" compose build headland || no_image
    get_caddy
    return 0
  fi
  if from_panel; then
    need_builder
    version="$(sed -n 's/^ *"version": "\([0-9.]*\)".*/\1/p' "$DIR/.paket/app/package.json" | head -n 1)"
    task "Image bauen" "Building the image" build_folder "$version" "$tag" "$DIR/.paket" || no_image
    rm -rf "$DIR/.paket"
    return 0
  fi
  if ! task "Image von ghcr.io laden" "Downloading the image from ghcr.io" compose pull headland; then
    [ "$tag" = "latest" ] || fail "Das Image mit dem Tag $tag ließ sich nicht laden. Prüf APP_TAG in $DIR/.env." \
      "The image with the tag $tag could not be downloaded. Check APP_TAG in $DIR/.env."
    warn "Das Skript baut das Image stattdessen aus dem Quellcode, das dauert ein paar Minuten." \
      "The script builds the image from the source code instead, this takes a few minutes."
    need_builder
    version="$(newest_version)"
    task "Image aus dem Quellcode bauen" "Building the image from the source code" build_from_github "$version" "$tag" || no_image
  fi
  get_caddy
}

container_state() {
  docker inspect -f '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' "$(compose ps -q headland 2>/dev/null | head -n 1)" 2>/dev/null || pick gestoppt stopped
}

wait_healthy() {
  local state="" seconds
  for seconds in $(seq 0 90); do
    state="$(container_state)"
    case "$state" in
      healthy)
        progress_end
        ok "Headland antwortet" "Headland answers"
        return 0
        ;;
      unhealthy | exited | dead) break ;;
    esac
    progress "$(pick "Headland startet" "Headland is starting")" "$seconds"
    sleep 1
  done
  progress_end
  compose logs --tail=20 headland 2>&1 | sed 's/^/  /' || true
  fail "Headland ist nicht hochgekommen (Zustand: $state). Mehr zeigt: sudo headland logs" "Headland did not come up (state: $state). See: sudo headland logs"
}

setup_code() { compose exec -T headland headland code 2>/dev/null </dev/null | tr -d '\r' || true; }
running_version() { compose exec -T headland headland version 2>/dev/null </dev/null | tr -d '\r' || true; }
contact_since() {
  local found
  found="$(compose exec -T headland headland contact 2>/dev/null </dev/null | tr -d '\r' || true)"
  if [[ ${found%% *} =~ ^[0-9]+$ ]] && [ "${found%% *}" -ge "$1" ]; then printf '%s' "${found#* }"; fi
}

commands() {
  say ""
  say "Alles Weitere zeigt das Menü: ${bold}sudo headland${reset}" "The menu shows everything else: ${bold}sudo headland${reset}"
}

report_node() {
  local begun="$1" seconds name="" list
  list="$(addresses | grep '\.' | head -n 4 | paste -sd ' ' - || true)"
  step "Verbindung zum Panel" "Connection to the panel"
  say "Das Panel verbindet sich von selbst mit diesem Rechner, sobald es Port $PORT hier erreicht." "The panel connects to this machine by itself as soon as it reaches port $PORT here."
  if [ -n "$list" ]; then say "Adressen dieses Rechners: ${bold}${list}${reset}" "Addresses of this machine: ${bold}${list}${reset}"; fi
  if [ -t 1 ] || [ "$YES" -eq 0 ]; then
    for seconds in $(seq 0 "${HEADLAND_WAIT:-90}"); do
      name="$(contact_since "$begun")"
      if [ -n "$name" ]; then break; fi
      progress "$(pick "Wartet auf das Panel" "Waiting for the panel")" "$seconds"
      sleep 1
    done
    progress_end
  fi
  if [ -n "$name" ]; then
    ok "Das Panel hat sich gemeldet, es nennt diesen Rechner ${bold}${name}${reset}" "The panel has made contact, it calls this machine ${bold}${name}${reset}"
  else
    warn "Das Panel hat sich noch nicht gemeldet. Stimmt dort die Adresse, und lässt deine Firewall Port $PORT durch?" \
      "The panel has not made contact yet. Is the address there correct, and does your firewall let port $PORT through?"
  fi
  say "Lass Port $PORT in der Firewall nur für die Adresse des Panels offen. Den Bereich $RANGE brauchen alle, die mitspielen." \
    "Keep port $PORT open in the firewall only for the address of the panel. Everyone who plays needs the range $RANGE."
  commands
}

report() {
  local code address tunnel="" ip
  code="$(setup_code)"
  ip="$(own_address || true)"
  address="$(reach_of)"
  if [ "$ACCESS" = "local" ]; then tunnel="ssh -L $PORT:127.0.0.1:$PORT ${SUDO_USER:-root}@${ip:-$(pick dein-server your-server)}"; fi
  step "Fertig" "Done"
  if [ -n "$tunnel" ]; then
    say "Headland ist nur auf diesem Rechner selbst erreichbar. Von einem anderen aus öffnest du zuerst einen Tunnel:" \
      "Headland is only reachable on this machine itself. From another one, open a tunnel first:"
    say ""
    say "  $tunnel"
    say ""
  fi
  if [ "$ACCESS" = "own" ]; then
    say "Leite $DOMAIN in deinem Webserver auf http://127.0.0.1:$PORT weiter. Beispiele stehen in der Anleitung:" \
      "Point $DOMAIN to http://127.0.0.1:$PORT in your web server. The guide has examples:"
    say "https://github.com/$REPO/blob/main/docs/https.md" "https://github.com/$REPO/blob/main/docs/en/https.md"
    say ""
  fi
  if [ -n "$code" ]; then
    say "Öffne diese Adresse im Browser und leg dein Konto an:" "Open this address in the browser and create your account:"
    say ""
    say "  ${bold}${address}/einrichten?code=${code}${reset}"
    if [ "$ROLE" = "panel" ]; then
      say ""
      say "Danach fragt Headland, welche Rechner du verbinden willst." "After that, Headland asks which machines you want to connect."
    fi
  else
    say "Melde dich an unter ${bold}${address}${reset}" "Sign in at ${bold}${address}${reset}"
  fi
  commands
}

finish() {
  if [ "$ROLE" = "node" ]; then report_node "$1"; else report; fi
}

remember() {
  cp -p "$DIR/.env" "$DIR/.env.vorher"
  if [ -z "$SOURCE" ]; then cp -p "$DIR/compose.yaml" "$DIR/.compose.vorher"; fi
  REPLACING=1
}

forget() {
  rm -f "$DIR/.env.vorher" "$DIR/.compose.vorher"
  REPLACING=""
}

go_back() {
  unhush
  if [ -z "$REPLACING" ]; then return 0; fi
  mv "$DIR/.env.vorher" "$DIR/.env"
  if [ -f "$DIR/.compose.vorher" ]; then
    mv "$DIR/.compose.vorher" "$DIR/compose.yaml"
    (cd "$DIR" && sha256sum compose.yaml >.compose.sha256)
  fi
  say "Es gelten weiter die bisherigen Einstellungen." "The previous settings stay in place."
}
trap go_back EXIT

start_containers() { compose up -d --no-build "$@"; }
start_again() {
  task "Container starten" "Starting the container" start_containers "$@" ||
    fail "Der Container ließ sich nicht starten. Mehr steht in $LOG." "The container could not be started. See $LOG for details."
  wait_healthy
}

install_headland() {
  local begun
  check_system
  fill_early
  if can_ask; then questions; else fill_in; fi
  if [ "$ROLE" = "node" ] && [ -z "$NODE" ]; then
    fail "Ein Node braucht den Schlüssel aus dem Panel: --node <schlüssel>" "A node needs the key from the panel: --node <key>"
  fi
  if [ "$ROLE" != "node" ]; then FROM=""; fi
  need_web_ports
  CHANGING=1
  step "Headland einrichten" "Setting up Headland"
  if ! can_ask && [ -n "$DOMAIN" ]; then ok "$DOMAIN $(dns_of "$DOMAIN")"; fi
  ensure_docker
  if [ "$ROLE" != "panel" ]; then check_registry; fi
  mkdir -p "$DIR"
  begun="$(date +%s)000"
  fetch_files
  write_env
  env_set HEADLAND_LANGUAGE "$LANGUAGE"
  get_image
  start_again
  finish "$begun"
}

fill_early() {
  if [ -n "$PORT" ] && port_busy "$PORT"; then fail "Port $PORT ist schon belegt. Nimm einen anderen mit --port." "Port $PORT is already in use. Choose another one with --port."; fi
  if [ -z "$TIMEZONE" ]; then guess_zone; fi
}

save_before_update() {
  local dir="$DIR/backups" file
  if [ "$ROLE" = "node" ] || [ "$(container_state)" != "healthy" ]; then return 0; fi
  mkdir -p "$dir"
  chmod 700 "$dir"
  file="$dir/vor-update-$(date +%Y-%m-%d-%H%M%S).tar.gz"
  if (umask 077 && compose exec -T headland headland backup >"$file" 2>>"$LOG" </dev/null) && gzip -t "$file" 2>/dev/null; then
    ok "Personen und Einstellungen gesichert in $file" "People and settings backed up to $file"
    find "$dir" -maxdepth 1 -name 'vor-update-*.tar.gz' | sort | head -n -3 | xargs -r rm -f
  else
    rm -f "$file"
    log "Keine Sicherung vor dem Update"
  fi
}

servers_here() { find "$DIR/data/servers" -mindepth 1 -maxdepth 1 -type d 2>/dev/null | wc -l; }

check_change() {
  local before
  before="$(env_get NODE_KEY)"
  if [ "$ROLE" = "node" ] && [ -z "$before" ] && [ -f "$DIR/data/headland.db" ]; then
    fail "In $DIR läuft schon ein Panel. Richte den Node auf einem anderen Rechner oder mit --dir in einem anderen Ordner ein." \
      "There is already a panel in $DIR. Set up the node on another machine or in another folder with --dir."
  fi
  if [ "$ROLE" != "node" ] && [ -n "$before" ]; then
    fail "In $DIR läuft ein Node. Richte das Panel auf einem anderen Rechner oder mit --dir in einem anderen Ordner ein." \
      "There is a node in $DIR. Set up the panel on another machine or in another folder with --dir."
  fi
  if [ "$ROLE" = "panel" ] && [ "$(servers_here)" -gt 0 ]; then
    fail "Auf diesem Rechner liegen noch $(servers_here) Minecraft-Server. Zieh sie im Panel zuerst auf einen Node um." \
      "There are still $(servers_here) Minecraft servers on this machine. Move them to a node in the panel first."
  fi
}

update_headland() {
  local before after begun
  installed || [ -f "$DIR/compose.yaml" ] || fail "In $DIR liegt keine Installation. Ohne --update richtest du Headland neu ein." \
    "There is no installation in $DIR. Leave out --update to set up Headland."
  begun="$(date +%s)000"
  if [ ! -f "$DIR/.env" ]; then
    cp "$DIR/$(pick .env.example .env.en.example)" "$DIR/.env"
    chmod 600 "$DIR/.env"
  fi
  if [ -n "$PORT" ] && [ "$PORT" != "$(env_get APP_PORT)" ]; then fill_early; fi
  read_env
  check_change
  step "Headland aktualisieren" "Updating Headland"
  ensure_docker
  before="$(running_version)"
  save_before_update
  need_web_ports
  CHANGING=1
  remember
  fetch_files
  if [ "$LANGUAGE_GIVEN" -eq 1 ]; then env_set HEADLAND_LANGUAGE "$LANGUAGE"; fi
  if [ -n "$GIVEN" ]; then write_env; fi
  get_image
  forget
  start_again --remove-orphans
  docker image prune -f --filter "label=org.opencontainers.image.title=Headland" >>"$LOG" 2>&1 || true
  after="$(running_version)"
  if [ -n "$before" ] && [ "$before" != "$after" ]; then
    ok "Headland ist jetzt auf $after, vorher $before. Deine Minecraft-Server liefen weiter." "Headland is now on $after, before that $before. Your Minecraft servers kept running."
  else
    ok "Headland $after ist aktuell" "Headland $after is up to date"
  fi
  if [ -n "$GIVEN" ]; then finish "$begun"; fi
}

apply() {
  local begun
  begun="$(date +%s)000"
  check_change
  need_web_ports
  step "Änderungen übernehmen" "Applying the changes"
  ensure_docker
  CHANGING=1
  remember
  write_env
  env_set HEADLAND_LANGUAGE "$LANGUAGE"
  get_caddy
  start_again --remove-orphans
  forget
  finish "$begun"
}

change_settings() {
  local before
  before="$(env_get HEADLAND_LANGUAGE)"
  LANGUAGE="${before:-$LANGUAGE}"
  printf '\n'
  again "$@"
  review || return 0
  apply
}

connect_help() {
  local address
  address="$(reach_of)"
  step "Einen Node verbinden" "Connecting a node"
  say "1. Öffne ${bold}${address}/verwaltung/nodes${reset} und wähl Node hinzufügen." "1. Open ${bold}${address}/verwaltung/nodes${reset} and choose Add node."
  say "2. Trag Name und Adresse des anderen Rechners ein." "2. Enter the name and address of the other machine."
  say "3. Kopier den Befehl, den Headland dir zeigt, und führ ihn dort aus." "3. Copy the command Headland shows you and run it there."
  if [ "$ACCESS" = "local" ]; then
    say ""
    say "Der andere Rechner holt sich das Programm vom Panel. Dafür muss er es erreichen, ändere den Zugang also vorher auf Domain oder Heimnetz." \
      "The other machine gets the program from the panel. It has to reach it for that, so change the access to a domain or the home network first."
  fi
}

choose_backup() {
  local file
  local -a rows=()
  while IFS= read -r file; do rows+=("$file|$(basename "$file")|$(du -h "$file" | awk '{ print $1 }')"); done < <(find "$DIR/backups" -maxdepth 1 -name '*.tar.gz' 2>/dev/null | sort -r | head -n 9)
  if [ "${#rows[@]}" -eq 0 ]; then
    say "Unter $DIR/backups liegt noch keine Sicherung." "There is no backup under $DIR/backups yet."
    return 0
  fi
  menu "$(pick "Welche Sicherung?" "Which backup?")" "" 1 "${rows[@]}" || return 0
  outside restore "$PICKED"
}

outside() {
  local code=0
  unhush
  "$BIN" "$@" <&3 || code=$?
  hush
  return "$code"
}

pause() {
  printf '\n%s%s%s' "$dim" "$(pick "Enter geht zurück zum Menü" "Enter goes back to the menu")" "$reset" >&3
  IFS= read -r -u 3 _ || true
}

manage() {
  local version state last="status"
  local -a rows
  can_ask || fail "Das Menü braucht ein Terminal. Alle Befehle zeigt: sudo headland help" "The menu needs a terminal. All commands are listed by: sudo headland help"
  while :; do
    ROLE=""
    ACCESS=""
    DOMAIN=""
    PORT=""
    BIND=""
    SFTP=""
    RANGE=""
    TIMEZONE=""
    read_env
    look_at_docker
    state="$(container_state)"
    version="$(running_version)"
    rows=("status|$(pick "Zustand ansehen" "Show the state")|$(if [ "$state" = "healthy" ]; then pick "läuft" "running"; else printf '%s' "$state"; fi)")
    if [ -n "$SOURCE" ]; then
      rows+=("rebuild|$(pick "Neu bauen und starten" "Rebuild and start")|$(pick "nach neuen Dateien in diesem Ordner, sichert vorher" "after new files in this folder, backs up first")")
    else
      rows+=("update|$(pick Aktualisieren Update)|$(pick "sichert vorher und holt die neueste Version" "backs up first and gets the newest version")")
    fi
    if [ "$ROLE" = "node" ]; then
      rows+=("key|$(pick "Neuen Schlüssel eintragen" "Enter a new key")|${NODE:0:4}…${NODE: -4}")
    else
      rows+=("access|$(pick "Zugang ändern" "Change the access")|$(access_name)")
      rows+=("role|$(pick "Rolle ändern" "Change the role")|$(role_name "$ROLE")")
      rows+=("connect|$(pick "Einen Node verbinden" "Connect a node")|$(pick "weiterer Rechner für Minecraft-Server" "another machine for Minecraft servers")")
    fi
    rows+=("settings|$(pick "Ports, Zeitzone und Sprache" "Ports, time zone and language")|Port $PORT, $TIMEZONE")
    if [ "$ROLE" != "node" ]; then
      rows+=("backup|$(pick "Jetzt sichern" "Back up now")|$(pick "Personen und Einstellungen, ohne Welten" "people and settings, without worlds")")
      rows+=("restore|$(pick "Sicherung einspielen" "Restore a backup")|")
      rows+=("code|$(pick "Adresse für das erste Konto" "Address for the first account")|")
    fi
    if [ "$state" = "healthy" ]; then
      rows+=("stop|$(pick "Anhalten" "Stop")|$(pick "deine Minecraft-Server laufen weiter" "your Minecraft servers keep running")")
    else
      rows+=("start|$(pick "Starten" "Start")|")
    fi
    if [ -z "$SOURCE" ]; then rows+=("repair|$(pick "Reparieren" "Repair")|$(pick "Dateien, Image und Container neu, die Daten bleiben" "new files, image and container, the data stays")"); fi
    rows+=("logs|$(pick "Protokoll mitlesen" "Follow the log")|$(pick "Strg C beendet es" "Ctrl C ends it")")
    rows+=("uninstall|$(pick "Entfernen" "Remove")|")
    rows+=("quit|$(pick "Beenden" "Quit")|")
    menu "Headland ${version:-} $(pick "auf diesem Rechner" "on this machine")" "$last" 1 "${rows[@]}" || return 0
    last="$PICKED"
    case "$PICKED" in
      quit) return 0 ;;
      uninstall)
        if outside uninstall; then return 0; fi
        ;;
      update)
        outside update || true
        ;;
      rebuild | repair) update_headland ;;
      access) change_settings ask_access ask_domain ;;
      role) change_settings ask_role ;;
      key) change_settings ask_key ;;
      settings) change_settings ask_language ;;
      connect) connect_help ;;
      restore) choose_backup || true ;;
      logs)
        trap - INT
        (trap 'exit 0' INT && outside logs) || true
        trap on_stop INT
        ;;
      *) outside "$PICKED" || true ;;
    esac
    CHANGING=0
    pause
  done
}

check_only() {
  check_system
  if [ "$DOCKER_STATE" = "ready" ]; then
    ensure_docker
    check_registry
  fi
  if installed; then
    ok "In $DIR liegt schon eine Installation, ein erneuter Aufruf zeigt ihr Menü" "There is already an installation in $DIR, running the script again shows its menu"
  else
    PORT="${PORT:-$(default_port)}"
    if port_busy "$PORT"; then warn "Port $PORT ist schon belegt" "Port $PORT is already in use"; else ok "Port $PORT ist frei" "Port $PORT is free"; fi
  fi
  if [ -n "$DOMAIN" ]; then ok "$DOMAIN $(dns_of "$DOMAIN")"; fi
  step "Ergebnis" "Result"
  if [ "$WARNINGS" -eq 0 ]; then
    ok "Der Rechner passt." "The machine is suitable."
  else
    say "Schau dir die Hinweise mit einem ! oben an." "Have a look at the notes marked with ! above."
  fi
}

check_options
look_around
DIR="${DIR:-/opt/headland}"
[[ $DIR =~ ^/[A-Za-z0-9._/-]+$ ]] || fail \
  "Der Installationsordner muss ein absoluter Pfad ohne Leerzeichen und Sonderzeichen sein, zum Beispiel /opt/headland." \
  "The installation folder has to be an absolute path without spaces or special characters, for example /opt/headland."
if [ -n "$SOURCE" ] && [ "$DIR" != "$SOURCE" ]; then SOURCE=""; fi
[ "$(id -u)" -eq 0 ] || fail "Starte das Skript mit sudo, es richtet Docker, den Ordner $DIR und den Befehl headland ein." \
  "Run the script with sudo, it sets up Docker, the folder $DIR and the command headland."
command -v curl >/dev/null 2>&1 || fail "curl fehlt. Installiere es zuerst, zum Beispiel mit: apt install curl" \
  "curl is missing. Install it first, for example with: apt install curl"
open_screen
init_log
printf '\n%sHeadland%s  %s\n' "$bold" "$reset" "$(pick "Minecraft-Server in Docker verwalten" "Manage Minecraft servers in Docker")"
if installed && [ "$LANGUAGE_GIVEN" -eq 0 ]; then
  case "$(env_get HEADLAND_LANGUAGE)" in de | en | fr | es | it | nl | pl | pt) speak "$(env_get HEADLAND_LANGUAGE)" ;; esac
fi
case "$MODE" in
  check) check_only ;;
  update) update_headland ;;
  menu)
    installed || fail "In $DIR liegt keine Installation." "There is no installation in $DIR."
    manage
    ;;
  *)
    if installed && [ -z "$GIVEN" ] && can_ask; then
      manage
    elif installed; then
      say "In $DIR liegt schon eine Installation. Sie wird aktualisiert, deine Daten bleiben." \
        "There is already an installation in $DIR. It will be updated, your data stays."
      update_headland
    else
      install_headland
    fi
    ;;
esac
