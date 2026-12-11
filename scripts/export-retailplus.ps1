<#
  Export every Retail Plus table to CSV files, so the new app can keep the full history.

  Run this ON THE SHOP PC where Retail Plus works (the one that can reach RPSERVER).
  It only reads from the database. Before reading, it asks SQL Server for a COPY_ONLY
  backup (.bak), which does not disturb Retail Plus's own backups.

  Usage (or double-click "Export Retail Plus data.cmd"):
    powershell -ExecutionPolicy Bypass -File export-retailplus.ps1
    powershell -ExecutionPolicy Bypass -File export-retailplus.ps1 -Server "RPSERVER" -OutDir "D:\RP_Export"

  Login: Windows login is tried first. If SQL Server refuses it, you are asked for the
  SQL login (user and password). The password is used for this run only and is never saved.

  The new app runs this script itself (Settings -> Retail Plus history -> Read from Retail Plus)
  with -NoPrompt: it then never asks anything. The SQL login comes in as -User plus the
  password in the RP_SQL_PASSWORD environment variable of this run only. Exit codes:
  0 done, 1 stopped, 3 the server wants a SQL login (line "NEEDS_SQL_LOGIN: <server>"),
  4 the SQL login was refused.
#>
param(
  [string]$Server = "RPSERVER",
  [string]$Database = "Retail_Plus",
  [string]$OutDir = "",
  [switch]$SkipBackup,
  [string]$User = "",
  [switch]$NoPrompt
)

$ErrorActionPreference = "Stop"
$script:ServerGiven = $PSBoundParameters.ContainsKey("Server")
Add-Type -AssemblyName System.Data

$stamp = Get-Date -Format "yyyy-MM-dd_HHmm"
if (-not $OutDir) { $OutDir = Join-Path ([Environment]::GetFolderPath("Desktop")) "RetailPlus_Export_$stamp" }
New-Item -ItemType Directory -Force -Path $OutDir | Out-Null
$inv = [Globalization.CultureInfo]::InvariantCulture

# Where is the database? Retail Plus's own settings file says which server it uses; only the
# server and database names are taken from it (never the password). Then a few usual names.
function Get-ServerCandidates {
  $list = New-Object System.Collections.Generic.List[string]
  if ($script:ServerGiven) { $list.Add($Server) }
  $configs = @(
    (Join-Path $PSScriptRoot "Retail Plus.exe.config"),
    "C:\gidsol\Retail Plus\Retail Plus.exe.config",
    "${env:ProgramFiles}\gidsol\Retail Plus\Retail Plus.exe.config",
    "${env:ProgramFiles(x86)}\gidsol\Retail Plus\Retail Plus.exe.config"
  )
  foreach ($c in $configs) {
    if ($c -and (Test-Path $c)) {
      foreach ($m in [regex]::Matches((Get-Content $c -Raw), '(?i)(data source|server)\s*=\s*([^;"]+)')) {
        $name = $m.Groups[2].Value.Trim()
        if ($name -and -not $list.Contains($name)) { $list.Add($name); Write-Host "Retail Plus settings point to server: $name" }
      }
    }
  }
  foreach ($n in @($Server, $env:COMPUTERNAME, "localhost", ".\SQLEXPRESS", "localhost\SQLEXPRESS")) { if (-not $list.Contains($n)) { $list.Add($n) } }
  return $list
}

function Open-Connection {
  $refused = $null
  foreach ($s in (Get-ServerCandidates)) {
    $conn = New-Object System.Data.SqlClient.SqlConnection "Server=$s;Database=$Database;Integrated Security=True;Connect Timeout=8"
    try { $conn.Open(); $script:Server = $s; Write-Host "Connected to $s with the Windows login."; return $conn }
    catch {
      $ex = $_.Exception; if ($ex.InnerException) { $ex = $ex.InnerException }
      $msg = $ex.Message.Split([Environment]::NewLine)[0]
      # "Login failed" means the server is there but wants the SQL login instead.
      if ($msg -match 'Login failed|Cannot open database') {
        Write-Host "  $s : found, but it wants the SQL login"
        if (-not $refused) { $refused = $s }
      } else { Write-Host "  $s : not found" }
    }
  }
  if (-not $refused) {
    throw "Could not find the Retail Plus database on this PC. Run this on the PC where Retail Plus works, with Retail Plus able to open."
  }
  $b = New-Object System.Data.SqlClient.SqlConnectionStringBuilder
  $b["Data Source"] = $refused; $b["Initial Catalog"] = $Database; $b["Connect Timeout"] = 15
  if ($User -and $env:RP_SQL_PASSWORD) {
    $b["User ID"] = $User; $b["Password"] = $env:RP_SQL_PASSWORD
  } elseif ($NoPrompt) {
    Write-Host "NEEDS_SQL_LOGIN: $refused"
    exit 3
  } else {
    Write-Host ""
    Write-Host "The server $refused wants the Retail Plus SQL login. A box will open: type the user name and password Retail Plus uses."
    $cred = Get-Credential -Message "SQL Server login for $refused (the one Retail Plus uses, often 'sa')"
    $b["User ID"] = $cred.UserName; $b["Password"] = $cred.GetNetworkCredential().Password
  }
  $conn = New-Object System.Data.SqlClient.SqlConnection $b.ConnectionString
  try { $conn.Open() } catch {
    if ($NoPrompt -and $_.Exception.Message -match 'Login failed') { Write-Host "LOGIN_REFUSED: $refused"; exit 4 }
    throw
  }
  $script:Server = $refused; Write-Host "Connected to $refused with the SQL login."; return $conn
}

function Format-Value($v) {
  if ($v -is [DBNull] -or $null -eq $v) { return "" }
  if ($v -is [DateTime]) { return $v.ToString("yyyy-MM-dd HH:mm:ss", $inv) }
  if ($v -is [byte[]]) { return "" }                      # pictures etc. are not exported
  if ($v -is [bool]) { if ($v) { return "1" } else { return "0" } }
  if ($v -is [IFormattable]) { return $v.ToString($null, $inv) }
  return [string]$v
}
function Format-Csv([string]$s) { return '"' + $s.Replace('"', '""') + '"' }

# Writes one table (any data reader) to CSV. While writing, notes each date column's first and
# last date and the total of each money column, so the export can be checked against Retail
# Plus's own reports. Returns rows, columns, dates, totals and the file's SHA-256.
function Write-Table($rd, [string]$file) {
  $utf8 = New-Object System.Text.UTF8Encoding($true)
  $w = New-Object System.IO.StreamWriter($file, $false, $utf8)
  try {
    $cols = @(); for ($i = 0; $i -lt $rd.FieldCount; $i++) { $cols += $rd.GetName($i) }
    $w.WriteLine(($cols | ForEach-Object { Format-Csv $_ }) -join ",")
    $minD = @{}; $maxD = @{}; $sums = @{}; $moneyCol = @{}
    for ($i = 0; $i -lt $rd.FieldCount; $i++) {
      $t = $rd.GetFieldType($i)
      $moneyCol[$i] = ($t -eq [decimal] -or $t -eq [double] -or $t -eq [single]) -and ($cols[$i] -match '(?i)^(dr|cr|debit|credit)$|amount|total|paid|balance|price|cost|qty|quantity')
    }
    $vals = New-Object object[] $rd.FieldCount
    $count = 0
    while ($rd.Read()) {
      [void]$rd.GetValues($vals)
      $w.WriteLine(($vals | ForEach-Object { Format-Csv (Format-Value $_) }) -join ",")
      for ($i = 0; $i -lt $vals.Length; $i++) {
        $v = $vals[$i]
        if ($v -is [DateTime]) {
          $n = $cols[$i]
          if (-not $minD.ContainsKey($n) -or $v -lt $minD[$n]) { $minD[$n] = $v }
          if (-not $maxD.ContainsKey($n) -or $v -gt $maxD[$n]) { $maxD[$n] = $v }
        } elseif ($moneyCol[$i] -and -not ($v -is [DBNull]) -and $null -ne $v) {
          $sums[$cols[$i]] = [decimal]$sums[$cols[$i]] + [decimal]$v
        }
      }
      $count++
    }
  } finally { $w.Close() }
  $rd.Close()
  $dates = @{}; foreach ($k in $minD.Keys) { $dates[$k] = @($minD[$k].ToString("yyyy-MM-dd", $inv), $maxD[$k].ToString("yyyy-MM-dd", $inv)) }
  $totals = @{}; foreach ($k in $sums.Keys) { $totals[$k] = [double][math]::Round($sums[$k], 2) }
  return [pscustomobject]@{
    rows = $count; columns = $cols; dates = $dates; totals = $totals
    sha256 = (Get-FileHash -Algorithm SHA256 -Path $file).Hash
  }
}

# A plain summary to read (and to send as a photo): rows, first and last date, money totals.
function Write-Summary($manifest, [string]$path, [string[]]$head) {
  $lines = @($head) + @("")
  foreach ($m in ($manifest | Where-Object { $_.rows -gt 0 } | Sort-Object rows -Descending)) {
    $d = ($m.dates.GetEnumerator() | Sort-Object Name | ForEach-Object { "$($_.Name) $($_.Value[0])..$($_.Value[1])" }) -join "; "
    $s = ($m.totals.GetEnumerator() | Sort-Object Name | ForEach-Object { "$($_.Name)=" + ([double]$_.Value).ToString("#,0.##", $inv) }) -join "; "
    $lines += ("{0,-40} {1,9} rows" -f $m.name, $m.rows)
    if ($d) { $lines += "    dates:  $d" }
    if ($s) { $lines += "    totals: $s" }
  }
  $empty = @($manifest | Where-Object { $_.rows -eq 0 } | ForEach-Object { $_.name })
  if ($empty.Count) { $lines += ""; $lines += "Empty tables: " + ($empty -join ", ") }
  $lines | Out-File -FilePath $path -Encoding utf8
}

try { $conn = Open-Connection }
catch {
  Write-Host ""
  Write-Host "STOPPED: $($_.Exception.Message)" -ForegroundColor Red
  Write-Host "Nothing was changed. Send a photo of this window if you need help."
  exit 1
}

if (-not $SkipBackup) {
  # The .bak is written by SQL Server itself, so the folder is on the SQL Server PC.
  try {
    $cmd = $conn.CreateCommand(); $cmd.CommandTimeout = 0
    $cmd.CommandText = "SELECT CAST(SERVERPROPERTY('InstanceDefaultBackupPath') AS nvarchar(400))"
    $dir = $cmd.ExecuteScalar()
    if ($dir -is [DBNull] -or -not $dir) { $dir = "C:\" }
    $bak = Join-Path $dir "Retail_Plus_before_export_$stamp.bak"
    $cmd.CommandText = "BACKUP DATABASE [$Database] TO DISK = @f WITH COPY_ONLY, INIT"
    [void]$cmd.Parameters.AddWithValue("@f", $bak)
    [void]$cmd.ExecuteNonQuery()
    Write-Host "Backup written on the SQL Server PC: $bak"
    # When SQL Server is on this same PC, keep a copy of the backup with the export.
    try { Copy-Item $bak $OutDir -ErrorAction Stop; Write-Host "  and copied into the export folder." }
    catch { Write-Host "  (copy it to the USB drive yourself from that folder)" }
  } catch {
    Write-Host "WARNING: backup failed: $($_.Exception.Message)"
    Write-Host "         Take a backup from Retail Plus itself before going further."
  }
}

$list = $conn.CreateCommand()
$list.CommandText = "SELECT TABLE_SCHEMA, TABLE_NAME, TABLE_TYPE FROM INFORMATION_SCHEMA.TABLES ORDER BY TABLE_TYPE, TABLE_NAME"
$objects = @(); $r = $list.ExecuteReader()
while ($r.Read()) { $objects += [pscustomobject]@{ Schema = $r.GetString(0); Name = $r.GetString(1); Type = $r.GetString(2) } }
$r.Close()

$manifest = @()
foreach ($o in $objects) {
  # Temp tables and "with stock" views are rebuilt by Retail Plus; they are exported too,
  # but a failure on a view is only a warning.
  $file = Join-Path $OutDir ($o.Name + ".csv")
  $count = 0
  try {
    $cmd = $conn.CreateCommand(); $cmd.CommandTimeout = 0
    $cmd.CommandText = "SELECT * FROM [" + $o.Schema + "].[" + $o.Name + "]"
    $rd = $cmd.ExecuteReader()
    $res = Write-Table $rd $file
    $count = $res.rows
    $manifest += [pscustomobject]@{
      name = $o.Name; type = $o.Type; rows = $res.rows; columns = $res.columns
      dates = $res.dates; totals = $res.totals; sha256 = $res.sha256
    }
  } catch {
    if ($rd -and -not $rd.IsClosed) { $rd.Close() }
    Write-Host ("{0,-45} SKIPPED: {1}" -f $o.Name, $_.Exception.Message)
    if (Test-Path $file) { Remove-Item $file -Force }
  }
}
$conn.Close()

$info = [pscustomobject]@{
  format = "retailplus-export-v1"; exportedAt = (Get-Date).ToString("yyyy-MM-dd HH:mm:ss", $inv)
  server = $Server; database = $Database; computer = $env:COMPUTERNAME; tables = $manifest
}
$info | ConvertTo-Json -Depth 5 | Out-File -FilePath (Join-Path $OutDir "manifest.json") -Encoding utf8

$summary = Join-Path $OutDir "export-summary.txt"
Write-Summary $manifest $summary @(
  "Retail Plus export  $($info.exportedAt)",
  "Server $Server  database $Database  computer $($env:COMPUTERNAME)"
)

# One zip for the USB stick (CSV files, manifest and summary; the .bak stays in the folder).
$zip = "$OutDir.zip"
if (-not $NoPrompt) { try {
  $files = Get-ChildItem -Path $OutDir -File | Where-Object { $_.Extension -ne ".bak" }
  Compress-Archive -Path $files.FullName -DestinationPath $zip -Force
  Write-Host ("Zip for the USB stick: {0} ({1:N1} MB)" -f $zip, ((Get-Item $zip).Length / 1MB))
} catch {
  Write-Host "(Could not make the zip: $($_.Exception.Message). Copy the folder instead.)"
} }
Write-Host ""
Write-Host "Done. Export folder: $OutDir"
Write-Host "Summary to check: $summary"
Write-Host "Copy the zip (or the whole folder) to the new app PC, then: Admin -> Settings -> Retail Plus history -> Bring in history."
