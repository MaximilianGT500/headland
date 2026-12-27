param(
  [ValidateSet('', 'all', 'panel', 'node')] [string] $Role = '',
  [ValidateSet('', 'domain', 'own', 'lan', 'local')] [string] $Access = '',
  [string] $Domain = '',
  [string] $Node = '',
  [string] $From = '',
  [string] $Port = '',
  [string] $Dir = '',
  [ValidateSet('', 'de', 'en', 'fr', 'es', 'it', 'nl', 'pl', 'pt')] [string] $Lang = '',
  [switch] $Update,
  [switch] $Check,
  [switch] $Yes
)

$ErrorActionPreference = 'Stop'
$Image = 'ghcr.io/maximiliangt500/headland'
$S = @{ Role = $Role; Access = $Access; Domain = $Domain; Node = $Node; From = $From; Port = $Port; Dir = $Dir; Lang = $Lang; Speech = 'de'; Yes = [bool] $Yes }
$Given = [bool] ($Role + $Access + $Domain + $Node + $From + $Port)
$Here = if ($PSScriptRoot) { $PSScriptRoot } else { '' }
function T([string] $German, [string] $English) {
  if ($S.Speech -eq 'de') { return $German }
  return $English
}
function Say([string] $German = '', [string] $English = $German) { Write-Host (T $German $English) }
function Step([string] $German, [string] $English) {
  Write-Host ''
  Write-Host (T $German $English) -ForegroundColor White
}
function Ok([string] $German, [string] $English = $German) {
  Write-Host 'OK' -ForegroundColor Green -NoNewline
  Write-Host ('  ' + (T $German $English))
}
function Warn([string] $German, [string] $English) {
  Write-Host '! ' -ForegroundColor Yellow -NoNewline
  Write-Host ('  ' + (T $German $English))
}
function Stop-Here([string] $German, [string] $English) {
  Write-Host ''
  Write-Host ((T 'Fehler:' 'Error:') + ' ' + (T $German $English)) -ForegroundColor Red
  throw 'headland-stop'
}

function Test-Run([scriptblock] $Work) {
  $ErrorActionPreference = 'Continue'
  & $Work *> $null
  return $LASTEXITCODE -eq 0
}
function Read-Run([scriptblock] $Work) {
  $ErrorActionPreference = 'Continue'
  $lines = & $Work 2> $null
  if ($LASTEXITCODE -ne 0) { return '' }
  return (($lines | ForEach-Object { [string] $_ }) -join "`n").Trim()
}
function Invoke-Run([scriptblock] $Work, [string] $German, [string] $English) {
  $ErrorActionPreference = 'Continue'
  & $Work | Out-Host
  if ($LASTEXITCODE -ne 0) { Stop-Here $German $English }
}

function Select-ByNumber([string] $Title, [object[]] $Rows, [int] $At) {
  Write-Host ''
  Write-Host $Title -ForegroundColor White
  for ($index = 0; $index -lt $Rows.Count; $index++) {
    Write-Host ('  {0}  {1}' -f ($index + 1), $Rows[$index].Label)
    if ($Rows[$index].Hint) { Write-Host ('     ' + $Rows[$index].Hint) -ForegroundColor DarkGray }
  }
  while ($true) {
    $answer = Read-Host ((T 'Nummer' 'Number') + " [$($At + 1)]")
    if (-not $answer) { return $Rows[$At].Value }
    $number = 0
    if ([int]::TryParse($answer, [ref] $number) -and $number -ge 1 -and $number -le $Rows.Count) { return $Rows[$number - 1].Value }
  }
}

function Select-ByKey([string] $Title, [object[]] $Rows, [int] $At) {
  $width = [Console]::WindowWidth - 1
  $height = $Rows.Count * 2 + 4
  if ($width -lt 40 -or [Console]::WindowHeight -le $height) { throw 'zu klein' }
  function Out-Fit([string] $Text, [string] $Color) {
    if ($Text.Length -gt $width) { $Text = $Text.Substring(0, $width - 3) + '...' }
    Write-Host $Text.PadRight($width) -ForegroundColor $Color
  }
  for ($line = 0; $line -lt $height; $line++) { Write-Host '' }
  $top = [Console]::CursorTop - $height
  $seen = [Console]::CursorVisible
  [Console]::CursorVisible = $false
  try {
    while ($true) {
      [Console]::SetCursorPosition(0, $top)
      Write-Host ''
      Out-Fit $Title 'White'
      for ($index = 0; $index -lt $Rows.Count; $index++) {
        $active = $index -eq $At
        Out-Fit ($(if ($active) { '  > ' } else { '    ' }) + $Rows[$index].Label) $(if ($active) { 'Green' } else { 'Gray' })
        Out-Fit ('    ' + $Rows[$index].Hint) 'DarkGray'
      }
      Write-Host ''
      Write-Host (T 'Pfeiltasten und Enter' 'Arrow keys and Enter').PadRight($width) -ForegroundColor DarkGray -NoNewline
      $key = [Console]::ReadKey($true)
      if ($key.Key -eq [ConsoleKey]::UpArrow) { $At = ($At + $Rows.Count - 1) % $Rows.Count }
      if ($key.Key -eq [ConsoleKey]::DownArrow) { $At = ($At + 1) % $Rows.Count }
      $number = [int] $key.KeyChar - [int] [char] '1'
      if ($number -ge 0 -and $number -lt $Rows.Count) { $At = $number }
      if ($key.Key -eq [ConsoleKey]::Enter) { break }
    }
  } finally {
    [Console]::CursorVisible = $seen
  }
  Write-Host ''
  return $Rows[$At].Value
}

function New-Row([string] $Value, [string] $Label, [string] $Hint = '') { return [pscustomobject] @{ Value = $Value; Label = $Label; Hint = $Hint } }

function Select-One([string] $Title, [object[]] $Rows, [string] $Current = '') {
  $at = 0
  for ($index = 0; $index -lt $Rows.Count; $index++) { if ($Rows[$index].Value -eq $Current) { $at = $index } }
  $byKey = $false
  try { $byKey = -not [Console]::IsInputRedirected -and $Host.Name -eq 'ConsoleHost' } catch { $byKey = $false }
  if ($byKey) { try { return Select-ByKey $Title $Rows $at } catch { if ($_.Exception.Message -eq 'headland-stop') { throw } } }
  return Select-ByNumber $Title $Rows $at
}

function Read-Text([string] $Title, [string] $Default, [scriptblock] $Problem) {
  while ($true) {
    Write-Host ''
    $answer = Read-Host ($Title + $(if ($Default) { " [$Default]" } else { '' }))
    if (-not $answer) { $answer = $Default }
    $answer = ([string] $answer).Trim()
    $wrong = & $Problem $answer
    if (-not $wrong) { return $answer }
    Write-Host $wrong -ForegroundColor Yellow
  }
}

$DomainProblem = {
  param($Text)
  if ($Text -notmatch '^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$') { T 'Die Domain sieht so aus: panel.example.com' 'The domain looks like this: panel.example.com' }
}
$KeyProblem = {
  param($Text)
  if ($Text -notmatch '^[A-Za-z0-9_-]{32,}$') { T 'Der Schlüssel ist nicht vollständig. Kopier ihn noch einmal.' 'The key is incomplete. Copy it again.' }
}
$PortProblem = {
  param($Text)
  if ($Text -notmatch '^\d{1,5}$' -or [int] $Text -lt 1 -or [int] $Text -gt 65535) { T 'Der Port muss zwischen 1 und 65535 liegen.' 'The port has to be between 1 and 65535.' }
}

function Get-EnvPath { return Join-Path $S.Dir '.env' }
function Read-Setting([string] $Name) {
  $path = Get-EnvPath
  if (-not (Test-Path -LiteralPath $path)) { return '' }
  foreach ($line in [IO.File]::ReadAllLines($path)) { if ($line.StartsWith("$Name=")) { return $line.Substring($Name.Length + 1).Trim() } }
  return ''
}
function Write-Settings([Collections.IDictionary] $Values) {
  $path = Get-EnvPath
  if (-not (Test-Path -LiteralPath $path)) {
    $sample = Join-Path $S.Dir $(if ($S.Speech -eq 'de') { '.env.example' } else { '.env.en.example' })
    if (Test-Path -LiteralPath $sample) { Copy-Item -LiteralPath $sample -Destination $path } else { [IO.File]::WriteAllText($path, '') }
  }
  $lines = New-Object 'Collections.Generic.List[string]'
  foreach ($line in [IO.File]::ReadAllLines($path)) { $lines.Add($line) }
  foreach ($name in $Values.Keys) {
    $value = $Values[$name]
    $at = -1
    for ($index = 0; $index -lt $lines.Count -and $at -lt 0; $index++) { if ($lines[$index].StartsWith("$name=")) { $at = $index } }
    if ($null -eq $value) {
      if ($at -ge 0) { $lines[$at] = "# $($lines[$at])" }
      continue
    }
    for ($index = 0; $index -lt $lines.Count -and $at -lt 0; $index++) { if ($lines[$index].StartsWith("# $name=")) { $at = $index } }
    if ($at -ge 0) { $lines[$at] = "$name=$value" } else { $lines.Add("$name=$value") }
  }
  [IO.File]::WriteAllText($path, (($lines -join "`n") + "`n"), (New-Object Text.UTF8Encoding($false)))
}

function Test-PortBusy([int] $Number) {
  $client = New-Object Net.Sockets.TcpClient
  try {
    $wait = $client.BeginConnect('127.0.0.1', $Number, $null, $null)
    return $wait.AsyncWaitHandle.WaitOne(400) -and $client.Connected
  } catch {
    return $false
  } finally {
    $client.Close()
  }
}
function Get-FreePort([int] $Wanted) {
  for ($number = $Wanted; $number -lt $Wanted + 100; $number++) { if (-not (Test-PortBusy $number)) { return $number } }
  return $Wanted
}
function Get-OwnAddress {
  try {
    $socket = New-Object Net.Sockets.Socket([Net.Sockets.AddressFamily]::InterNetwork, [Net.Sockets.SocketType]::Dgram, [Net.Sockets.ProtocolType]::Udp)
    $socket.Connect('192.0.2.1', 9)
    $address = $socket.LocalEndPoint.Address.ToString()
    $socket.Close()
    return $address
  } catch {
    return 'localhost'
  }
}

function Test-Machine {
  Step 'Rechner prüfen' 'Checking the machine'
  if (-not (Get-Command docker -ErrorAction SilentlyContinue)) {
    Stop-Here 'Docker fehlt. Installiere Docker Desktop von https://www.docker.com/products/docker-desktop/ und starte dieses Skript danach noch einmal.' `
      'Docker is missing. Install Docker Desktop from https://www.docker.com/products/docker-desktop/ and run this script again.'
  }
  if (-not (Test-Run { docker info })) {
    $desktop = Join-Path $env:ProgramFiles 'Docker\Docker\Docker Desktop.exe'
    if ($Check -or -not (Test-Path -LiteralPath $desktop)) { Stop-Here 'Docker läuft gerade nicht. Starte Docker Desktop und versuch es noch einmal.' 'Docker is not running right now. Start Docker Desktop and try again.' }
    Say 'Docker Desktop startet, das dauert einen Moment.' 'Docker Desktop is starting, this takes a moment.'
    Start-Process -FilePath $desktop
    $ready = $false
    for ($round = 0; $round -lt 60 -and -not $ready; $round++) {
      Start-Sleep -Seconds 3
      $ready = Test-Run { docker info }
    }
    if (-not $ready) { Stop-Here 'Docker Desktop ist nicht hochgekommen. Öffne es und sieh nach, was es meldet.' 'Docker Desktop did not come up. Open it and see what it reports.' }
  }
  Ok ('Docker ' + (Read-Run { docker version --format '{{.Server.Version}}' }))
  $compose = (Read-Run { docker compose version --short }) -replace '^v', '' -replace '[-+].*$', ''
  if (-not $compose -or [version] $compose -lt [version] '2.24.0') {
    Stop-Here 'Docker Compose ist zu alt, Headland braucht mindestens 2.24. Aktualisiere Docker Desktop.' 'Docker Compose is too old, Headland needs at least 2.24. Update Docker Desktop.'
  }
  $memory = [long] 0
  if ([long]::TryParse((Read-Run { docker info --format '{{.MemTotal}}' }), [ref] $memory) -and $memory -gt 0) {
    $size = [math]::Round($memory / 1073741824, 1)
    if ($memory -lt 3221225472 -and $S.Role -ne 'panel') {
      Warn "Docker darf nur $size GB Arbeitsspeicher benutzen. Mehr gibst du ihm in Docker Desktop unter Settings, Resources." "Docker may only use $size GB of memory. Give it more in Docker Desktop under Settings, Resources."
    } else {
      Ok "$size GB Arbeitsspeicher für Docker" "$size GB of memory for Docker"
    }
  }
}

function Get-State {
  Push-Location -LiteralPath $S.Dir
  try {
    $id = Read-Run { docker compose ps -q headland }
    if (-not $id) { return 'stopped' }
    return Read-Run { docker inspect -f '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' $id }
  } finally {
    Pop-Location
  }
}
function Read-Inside([string] $Command) {
  Push-Location -LiteralPath $S.Dir
  try { return Read-Run { docker compose exec -T headland headland $Command } } finally { Pop-Location }
}
function Get-RoleName([string] $Name) {
  switch ($Name) {
    'panel' { return T 'Nur das Panel' 'Only the panel' }
    'node' { return T 'Nur Minecraft-Server, als Node' 'Only Minecraft servers, as a node' }
    default { return T 'Panel und Minecraft-Server' 'Panel and Minecraft servers' }
  }
}
function Get-Address {
  if ($S.Domain) { return "https://$($S.Domain)" }
  if ($S.Access -eq 'lan') { return "http://$(Get-OwnAddress):$($S.Port)" }
  return "http://localhost:$($S.Port)"
}

function Read-Now {
  $S.Role = if (Read-Setting 'NODE_KEY') { 'node' } elseif ((Read-Setting 'PANEL_ONLY') -eq '1') { 'panel' } else { 'all' }
  $S.Node = Read-Setting 'NODE_KEY'
  $S.From = Read-Setting 'HEADLAND_FROM'
  $S.Port = Read-Setting 'APP_PORT'
  if (-not $S.Port) { $S.Port = if ($S.Role -eq 'node') { '8081' } else { '8080' } }
  $S.Domain = Read-Setting 'DOMAIN'
  $bind = Read-Setting 'APP_BIND'
  $S.Access = if ($S.Domain -and (Read-Setting 'COMPOSE_PROFILES') -match 'caddy') { 'domain' } elseif ($S.Domain) { 'own' } elseif ($bind -and $bind -ne '127.0.0.1') { 'lan' } else { 'local' }
}

function Request-Role {
  $S.Role = Select-One (T 'Was soll auf diesem Rechner laufen?' 'What should run on this machine?') @(
    (New-Row 'all' (Get-RoleName 'all') (T 'Alles auf einem Rechner. Weitere kannst du später dazunehmen.' 'Everything on one machine. You can add more later.')),
    (New-Row 'panel' (Get-RoleName 'panel') (T 'Die Minecraft-Server laufen auf anderen Rechnern, den Nodes.' 'The Minecraft servers run on other machines, the nodes.')),
    (New-Row 'node' (Get-RoleName 'node') (T 'Das Panel läuft schon woanders und steuert diesen Rechner.' 'The panel already runs elsewhere and controls this machine.'))
  ) $S.Role
}
function Request-Access {
  $S.Access = Select-One (T 'Wie willst du das Panel erreichen?' 'How do you want to reach the panel?') @(
    (New-Row 'local' (T 'Nur von diesem Rechner aus' 'Only from this machine') (T 'Im Browser unter localhost.' 'In the browser under localhost.')),
    (New-Row 'lan' (T 'Im Heimnetz' 'In the home network') (T 'Auch vom Handy aus. Ohne HTTPS, also nicht fürs offene Internet.' 'Also from your phone. Without HTTPS, so not for the open internet.')),
    (New-Row 'domain' (T 'Von überall über eine Domain' 'From anywhere through a domain') (T 'Mit HTTPS. Caddy holt das Zertifikat, die Ports 80 und 443 müssen frei sein.' 'With HTTPS. Caddy gets the certificate, ports 80 and 443 have to be free.')),
    (New-Row 'own' (T 'Über meinen eigenen Webserver oder einen Tunnel' 'Through my own web server or a tunnel') (T 'Zum Beispiel ein Tunnel von Cloudflare.' 'For example a Cloudflare tunnel.'))
  ) $(if ($S.Access) { $S.Access } else { 'local' })
  if ($S.Access -eq 'domain' -or $S.Access -eq 'own') {
    $S.Domain = (Read-Text (T 'Domain, zum Beispiel panel.example.com' 'Domain, for example panel.example.com') $S.Domain $DomainProblem).ToLowerInvariant()
  } else {
    $S.Domain = ''
  }
}

function Save-Settings {
  $values = [ordered] @{ APP_PORT = $S.Port; HEADLAND_LANGUAGE = $S.Lang }
  if ($S.Role -eq 'panel') { $values.PANEL_ONLY = '1' } else { $values.PANEL_ONLY = $null }
  if ($S.Role -eq 'node') {
    $values.NODE_KEY = $S.Node
    $values.APP_BIND = '0.0.0.0'
    $values.SFTP_BIND = '127.0.0.1'
    if ($S.From) { $values.HEADLAND_FROM = $S.From }
  } else {
    $values.APP_BIND = if ($S.Access -eq 'lan') { '0.0.0.0' } else { '127.0.0.1' }
    $values.DOMAIN = $S.Domain
    $values.TRUST_PROXY = if ($S.Domain) { '1' } else { '0' }
    $values.COMPOSE_PROFILES = if ($S.Access -eq 'domain') { 'caddy' } else { $null }
  }
  try { $values.TZ = Get-ZoneName } catch { $values.Remove('TZ') }
  Write-Settings $values
  Ok "Einstellungen in $(Get-EnvPath)" "Settings in $(Get-EnvPath)"
}
function Get-ZoneName {
  $known = @{ 'W. Europe Standard Time' = 'Europe/Berlin'; 'Romance Standard Time' = 'Europe/Paris'; 'Central European Standard Time' = 'Europe/Warsaw'; 'GMT Standard Time' = 'Europe/London'; 'Eastern Standard Time' = 'America/New_York'; 'Central Standard Time' = 'America/Chicago'; 'Pacific Standard Time' = 'America/Los_Angeles'; 'E. South America Standard Time' = 'America/Sao_Paulo' }
  $id = [TimeZoneInfo]::Local.Id
  if ($id -match '/') { return $id }
  if ($known.ContainsKey($id)) { return $known[$id] }
  throw 'unbekannt'
}

function Get-Parcel {
  [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
  $hash = [Security.Cryptography.SHA256]::Create().ComputeHash([Text.Encoding]::UTF8.GetBytes("paket:$($S.Node)"))
  $ticket = (($hash | ForEach-Object { $_.ToString('x2') }) -join '')
  $file = Join-Path ([IO.Path]::GetTempPath()) "headland-$PID.tar.gz"
  try {
    Invoke-WebRequest -UseBasicParsing -Uri "$($S.From)/paket.tar.gz" -Headers @{ 'x-headland-node' = $ticket } -OutFile $file
  } catch {
    Stop-Here "Das Panel unter $($S.From) gibt das Programm nicht heraus: $($_.Exception.Message)" "The panel at $($S.From) does not hand out the program: $($_.Exception.Message)"
  }
  New-Item -ItemType Directory -Force -Path $S.Dir | Out-Null
  Invoke-Run { tar -xzf $file -C $S.Dir } 'Das Paket ließ sich nicht entpacken.' 'The package could not be unpacked.'
  Remove-Item -LiteralPath $file -Force
  Ok 'Programm vom Panel geladen' 'Program loaded from the panel'
}

function Start-Headland {
  $since = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
  Step 'Headland starten' 'Starting Headland'
  Say 'Beim ersten Mal baut Docker das Image, das dauert ein paar Minuten.' 'The first time Docker builds the image, this takes a few minutes.'
  Push-Location -LiteralPath $S.Dir
  try {
    Invoke-Run { docker compose up -d --build --remove-orphans } 'Der Container ließ sich nicht starten, der Grund steht oben.' 'The container could not be started, the reason is above.'
  } finally {
    Pop-Location
  }
  $state = ''
  for ($round = 0; $round -lt 90 -and $state -ne 'healthy'; $round++) {
    Start-Sleep -Seconds 1
    $state = Get-State
    if ($state -eq 'exited' -or $state -eq 'unhealthy') { break }
  }
  if ($state -ne 'healthy') { Stop-Here "Headland ist nicht hochgekommen ($state). Mehr zeigt: docker compose logs headland" "Headland did not come up ($state). See: docker compose logs headland" }
  Ok 'Headland antwortet' 'Headland answers'
  if ($S.Role -eq 'node') { Wait-Panel $since } else { Show-Address }
}
function Wait-Panel([long] $Since) {
  Step 'Verbindung zum Panel' 'Connection to the panel'
  Say "Trag im Panel als Adresse $(Get-OwnAddress) und als Port $($S.Port) ein. Fragt die Windows-Firewall, erlaub den Zugriff." "Enter $(Get-OwnAddress) as the address and $($S.Port) as the port in the panel. If the Windows firewall asks, allow access."
  for ($round = 0; $round -lt 45; $round++) {
    $parts = (Read-Inside 'contact') -split ' ', 2
    $at = [long] 0
    if ($parts.Count -eq 2 -and [long]::TryParse($parts[0], [ref] $at) -and $at -ge $Since) {
      Ok "Das Panel hat sich gemeldet, es nennt diesen Rechner $($parts[1])" "The panel has made contact, it calls this machine $($parts[1])"
      return
    }
    Start-Sleep -Seconds 2
  }
  Warn 'Das Panel hat sich noch nicht gemeldet. Es versucht es weiter, auch wenn du dieses Fenster schließt.' 'The panel has not made contact yet. It keeps trying, even if you close this window.'
}
function Show-Address {
  $code = Read-Inside 'code'
  $address = Get-Address
  if ($code) { $address = "$address/einrichten?code=$code" }
  Step 'Fertig' 'Done'
  if ($S.Access -eq 'own') { Say "Leite $($S.Domain) auf http://127.0.0.1:$($S.Port) weiter." "Forward $($S.Domain) to http://127.0.0.1:$($S.Port)." }
  if ($code) { Say 'Öffne diese Adresse und leg dein Konto an:' 'Open this address and create your account:' } else { Say 'Headland läuft unter:' 'Headland is running at:' }
  Write-Host ''
  Write-Host "  $address" -ForegroundColor Green
  if (-not $S.Yes -and $S.Access -ne 'own') { try { Start-Process $address } catch { Write-Host '' } }
}

function Install-Headland {
  if (-not $S.Yes) {
    if (-not $S.Lang) {
      $S.Lang = Select-One 'Sprache / Language' @(
        (New-Row 'de' 'Deutsch'), (New-Row 'en' 'English'), (New-Row 'fr' 'Français'), (New-Row 'es' 'Español'),
        (New-Row 'it' 'Italiano'), (New-Row 'nl' 'Nederlands'), (New-Row 'pl' 'Polski'), (New-Row 'pt' 'Português')
      ) $S.Speech
      $S.Speech = if ($S.Lang -eq 'de') { 'de' } else { 'en' }
    }
    if (-not $S.Role) { Request-Role }
    if ($S.Role -eq 'node' -and -not $S.Node) {
      $S.Node = Read-Text (T 'Schlüssel aus dem Panel, unter Verwaltung, Nodes, Node hinzufügen' 'Key from the panel, under Administration, Nodes, Add node') '' $KeyProblem
    }
    if ($S.Role -ne 'node' -and -not $S.Access) { if ($S.Domain) { $S.Access = 'domain' } else { Request-Access } }
  }
  if (-not $S.Lang) { $S.Lang = $S.Speech }
  if (-not $S.Role) { $S.Role = 'all' }
  if ($S.Role -ne 'node' -and -not $S.Access) { $S.Access = if ($S.Domain) { 'domain' } else { 'local' } }
  $wanted = if ($S.Role -eq 'node') { 8081 } else { 8080 }
  if (-not $S.Port) { $S.Port = [string] (Get-FreePort $wanted) }
  if (-not $S.Yes) {
    $S.Port = Read-Text (T 'Port auf diesem Rechner' 'Port on this machine') $S.Port $PortProblem
  }
  if ($S.Role -eq 'node' -and $S.From) { Get-Parcel }
  Step 'Headland einrichten' 'Setting up Headland'
  Save-Settings
  Start-Headland
}

function Show-Menu {
  while ($true) {
    Read-Now
    $state = Get-State
    $rows = @(
      (New-Row 'open' (T 'Im Browser öffnen' 'Open in the browser') $(if ($S.Role -eq 'node') { '' } else { Get-Address })),
      (New-Row 'update' (T 'Neu bauen und starten' 'Rebuild and start') (T 'Nach neuen Dateien in diesem Ordner. Deine Daten bleiben.' 'After new files in this folder. Your data stays.')),
      (New-Row 'access' (T 'Zugang und Port ändern' 'Change access and port') $(if ($S.Role -eq 'node') { "Port $($S.Port)" } else { Get-Address })),
      (New-Row 'role' (T 'Rolle ändern' 'Change the role') (Get-RoleName $S.Role)),
      (New-Row 'logs' (T 'Protokoll ansehen' 'Show the log') (T 'Die letzten 100 Zeilen.' 'The last 100 lines.')),
      $(if ($state -eq 'healthy') { New-Row 'stop' (T 'Anhalten' 'Stop') (T 'Deine Minecraft-Server laufen weiter.' 'Your Minecraft servers keep running.') } else { New-Row 'start' (T 'Starten' 'Start') }),
      (New-Row 'quit' (T 'Beenden' 'Quit'))
    )
    if ($S.Role -eq 'node') { $rows = @($rows | Where-Object { $_.Value -ne 'open' -and $_.Value -ne 'role' }) }
    $picked = Select-One ('Headland ' + (Read-Inside 'version') + ', ' + $(if ($state -eq 'healthy') { T 'läuft' 'running' } else { $state })) $rows
    switch ($picked) {
      'quit' { return }
      'open' { Show-Address }
      'update' {
        if ($S.From) { Get-Parcel }
        Start-Headland
      }
      'access' {
        if ($S.Role -ne 'node') { Request-Access }
        $S.Port = Read-Text (T 'Port auf diesem Rechner' 'Port on this machine') $S.Port $PortProblem
        Save-Settings
        Start-Headland
      }
      'role' {
        $before = $S.Role
        Request-Role
        if ($S.Role -eq 'node') {
          Warn 'Hier läuft schon ein Panel. Für einen Node nimmst du einen anderen Rechner oder einen zweiten Ordner.' 'There is already a panel here. Use another machine or a second folder for a node.'
          $S.Role = $before
        } elseif ($S.Role -ne $before) {
          Save-Settings
          Start-Headland
        }
      }
      'logs' { Push-Location -LiteralPath $S.Dir; try { docker compose logs --tail 100 headland | Out-Host } finally { Pop-Location } }
      'stop' { Push-Location -LiteralPath $S.Dir; try { docker compose stop | Out-Host } finally { Pop-Location } }
      'start' { Push-Location -LiteralPath $S.Dir; try { docker compose up -d | Out-Host } finally { Pop-Location } }
    }
  }
}

try {
  if ($S.Lang) { $S.Speech = if ($S.Lang -eq 'de') { 'de' } else { 'en' } } elseif ((Get-Culture).TwoLetterISOLanguageName -ne 'de') { $S.Speech = 'en' }
  $S.From = $S.From.TrimEnd('/')
  $S.Domain = ($S.Domain -replace '^https?://', '' -replace '/.*$', '').ToLowerInvariant()
  if ($S.Node) { $S.Role = 'node' }
  if (-not $S.Dir) {
    if ($Here -and (Test-Path -LiteralPath (Join-Path $Here 'compose.yaml'))) { $S.Dir = $Here } else { $S.Dir = Join-Path $HOME 'headland' }
  }
  Write-Host ''
  Write-Host 'Headland' -ForegroundColor White -NoNewline
  Write-Host ('  ' + (T 'Minecraft-Server in Docker verwalten' 'Manage Minecraft servers in Docker'))
  if ($S.Node -and (& $KeyProblem $S.Node)) { Stop-Here 'Der Schlüssel hinter -Node ist nicht vollständig.' 'The key after -Node is incomplete.' }
  if ($S.Domain -and (& $DomainProblem $S.Domain)) { Stop-Here "Die Domain $($S.Domain) ist ungültig." "The domain $($S.Domain) is not valid." }
  if ($S.Port -and (& $PortProblem $S.Port)) { Stop-Here 'Der Port muss zwischen 1 und 65535 liegen.' 'The port has to be between 1 and 65535.' }
  if ($S.Role -eq 'node' -and $S.Yes -and -not $S.Node) { Stop-Here 'Ein Node braucht den Schlüssel aus dem Panel: -Node <Schlüssel>' 'A node needs the key from the panel: -Node <key>' }
  Test-Machine
  $ready = Test-Path -LiteralPath (Join-Path $S.Dir 'compose.yaml')
  $used = $ready -and ((Test-Path -LiteralPath (Get-EnvPath)) -or (Test-Path -LiteralPath (Join-Path $S.Dir 'data')))
  if ($Check) {
    Ok 'Der Rechner passt.' 'The machine is suitable.'
  } elseif (-not $ready -and -not ($S.Role -eq 'node' -and $S.From)) {
    Stop-Here "In $($S.Dir) liegt kein Headland. Entpack das ZIP und starte install.ps1 aus dem Ordner darin." "There is no Headland in $($S.Dir). Unpack the ZIP and run install.ps1 from the folder inside it."
  } elseif ($used -and $Update) {
    Read-Now
    $S.Yes = $true
    if ($S.From) { Get-Parcel }
    Start-Headland
  } elseif ($used -and -not $Given -and -not $S.Yes) {
    $S.Lang = Read-Setting 'HEADLAND_LANGUAGE'
    if (-not $S.Lang) { $S.Lang = $S.Speech }
    Show-Menu
  } else {
    Install-Headland
  }
} catch {
  if ($_.Exception.Message -ne 'headland-stop') { throw }
  if ($Here) { exit 1 }
}
