param(
  [string]$SourceUrl,
  [string]$FallbackUrl,
  [switch]$Force
)

$ErrorActionPreference = "Stop"

try {
  [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
} catch {
}

function Write-Info {
  param([string]$Message)
  Write-Host $Message
}

function Fail {
  param([string]$Message)
  Write-Error $Message
  exit 1
}

function Update-SourcesFile {
  param(
    [string]$SourceUrl,
    [string]$Sha256
  )

  $sourcesPath = Join-Path $root "SOURCES.md"
  if (-not (Test-Path $sourcesPath)) {
    return
  }

  $content = Get-Content -Path $sourcesPath -Raw
  $updated = $content
  $updated = [regex]::Replace($updated, '(?m)^- DATCOM source URL:.*$', "- DATCOM source URL: $SourceUrl")
  $updated = [regex]::Replace($updated, '(?m)^- DATCOM source SHA256:.*$', "- DATCOM source SHA256: $Sha256")

  if ($updated -ne $content) {
    Set-Content -Path $sourcesPath -Value $updated -Encoding ASCII
  }
}

$root = Split-Path -Parent $PSScriptRoot
$buildDir = Join-Path $root "build"
$srcDir = Join-Path $buildDir "datcom-src"
$sourcesDir = Join-Path $root "sources"
$userAgent = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36"

if (-not (Test-Path $buildDir)) {
  New-Item -ItemType Directory -Path $buildDir -Force | Out-Null
}
if (-not (Test-Path $srcDir)) {
  New-Item -ItemType Directory -Path $srcDir -Force | Out-Null
}
if (-not (Test-Path $sourcesDir)) {
  New-Item -ItemType Directory -Path $sourcesDir -Force | Out-Null
}

function Get-FortranSources {
  param([string]$Dir)
  Get-ChildItem -Path $Dir -Recurse -File -Include *.for,*.f,*.f77,*.f90 -ErrorAction SilentlyContinue
}

function PatchDatcomBounds {
  param([string]$FilePath)
  if (-not (Test-Path $FilePath)) {
    return
  }
  $content = Get-Content -Path $FilePath -Raw
  $pattern = 'DIMENSION\s+A\(195\),\s*B\(49\),\s*BD\(59\),\s*WB\(39\),\s*D\(55\),\s*BW\(21\),\s*BODY\(2\),\s*WING\(2\)'
  if ($content -match $pattern) {
    $updated = [regex]::Replace($content, $pattern, 'DIMENSION A(195),B(49),BD(762),WB(39),D(55),BW(21),BODY(2),WING(2)')
    Set-Content -Path $FilePath -Value $updated
    Write-Info "Patched datcom.f bounds for flang compatibility."
  }
}

function PatchDatcomFormats {
  param([string]$FilePath)
  if (-not (Test-Path $FilePath)) {
    return
  }
  $content = Get-Content -Path $FilePath -Raw
  $updated = $content

  if ($updated -notmatch 'CHARACTER\*4 FOR, FOR1, FOR2, FOR3, FOR3A') {
    $updated = [regex]::Replace(
      $updated,
      '(?m)^\s*DIMENSION ICONT\(11\), FOR\(46\), OPT\(4\)\s*$',
      '$0' + "`r`n      CHARACTER*4 FOR, FOR1, FOR2, FOR3, FOR3A`r`n      CHARACTER*4 FORSAV, FORSAW, FORSAX",
      1
    )
  }

  if ($updated -notmatch 'CHARACTER\*4 FOR\r?\n\s*LOGICAL NN,NM') {
    $updated = [regex]::Replace(
      $updated,
      '(?m)^!\s*above,\s*DIMENSION A\(195\),AIN\(154\) changed to A\(\*\),AIN\(\*\)\s*RLC\s*2020Dec14\s*$',
      '$0' + "`r`n      CHARACTER*4 FOR",
      1
    )
  }

  if ($updated -notmatch 'CHARACTER\*4 FOR\r?\n\s*EQUIVALENCE\(WINGIN\(15\),WTYPE\)') {
    $updated = [regex]::Replace(
      $updated,
      '(?m)^\s*DIMENSION ICONT\(11\), FOR\(46\)\s*$',
      '$0' + "`r`n      CHARACTER*4 FOR",
      1
    )
  }

  if ($updated -notmatch 'CHARACTER\*4 FOR, FOR2, FOR3') {
    $updated = [regex]::Replace(
      $updated,
      '(?m)^\s*&\s*,FOR3\(42\)\s*$',
      '$0' + "`r`n      CHARACTER*4 FOR, FOR2, FOR3",
      1
    )
  }

  if ($updated -notmatch 'CHARACTER\*4 FOR, FOT, FOH') {
    $updated = [regex]::Replace(
      $updated,
      '(?m)^\s*DIMENSION IFOH\(11\), FOH\(46\)\s*$',
      '$0' + "`r`n      CHARACTER*4 FOR, FOT, FOH",
      1
    )
  }

  if ($updated -notmatch 'CHARACTER\*4 FOT\r?\n\s*DIMENSION DELT\(20\)') {
    $updated = [regex]::Replace(
      $updated,
      '(?m)^\s*DIMENSION FOT\(46\),IFOT\(11\),CLUT\(20\),CDUT\(20\),CMUT\(20\)\s*$',
      '$0' + "`r`n      CHARACTER*4 FOT",
      1
    )
  }

  if ($updated -ne $content) {
    Set-Content -Path $FilePath -Value $updated
    Write-Info "Patched datcom.f format arrays for flang runtime."
  }
}

function PatchDatcomScratch {
  param([string]$FilePath)
  if (-not (Test-Path $FilePath)) {
    return
  }
  $content = Get-Content -Path $FilePath -Raw
  $updated = $content

  $replacements = @{
    "OPEN(UNIT=8,  STATUS='SCRATCH', ACTION='READWRITE')" = "OPEN(UNIT=8,  FILE='for008.tmp', STATUS='REPLACE', ACTION='READWRITE')"
    "OPEN(UNIT=9,  STATUS='SCRATCH', ACTION='READWRITE')" = "OPEN(UNIT=9,  FILE='for009.tmp', STATUS='REPLACE', ACTION='READWRITE')"
    "OPEN(UNIT=10, STATUS='SCRATCH', ACTION='READWRITE')" = "OPEN(UNIT=10, FILE='for010.tmp', STATUS='REPLACE', ACTION='READWRITE')"
    "OPEN(UNIT=11, STATUS='SCRATCH', ACTION='READWRITE')" = "OPEN(UNIT=11, FILE='for011.tmp', STATUS='REPLACE', ACTION='READWRITE')"
    "OPEN(UNIT=12, STATUS='SCRATCH', ACTION='READWRITE')" = "OPEN(UNIT=12, FILE='for012.tmp', STATUS='REPLACE', ACTION='READWRITE')"
  }

  foreach ($pair in $replacements.GetEnumerator()) {
    $updated = $updated.Replace($pair.Key, $pair.Value)
  }

  if ($updated -ne $content) {
    Set-Content -Path $FilePath -Value $updated
    Write-Info "Patched datcom.f scratch files for wasm runtime."
  }
}

function PatchDatcomInputUnit {
  param([string]$FilePath)
  if (-not (Test-Path $FilePath)) {
    return
  }
  $content = Get-Content -Path $FilePath -Raw
  $updated = $content

  $updated = $updated.Replace(
    "1000 READ(5,1020,END=1110) (KOL(I),I=1,80)",
    "1000 READ(15,1020,END=1110) (KOL(I),I=1,80)"
  )
  $updated = $updated.Replace(
    "OPEN(UNIT=5,  FILE=fileName, STATUS='OLD',",
    "OPEN(UNIT=15, FILE=fileName(1:LEN_TRIM(fileName)), STATUS='OLD',"
  )
  $updated = $updated.Replace(
    "OPEN(UNIT=15, FILE=fileName, STATUS='OLD',                              &`r`n     &    IOSTAT=errCode, ACTION='READ', POSITION='REWIND')",
    "OPEN(UNIT=15, FILE=fileName(1:LEN_TRIM(fileName)), STATUS='OLD', &`r`n     &    IOSTAT=errCode)"
  )
  $updated = $updated.Replace(
    "OPEN(UNIT=15, FILE=fileName, STATUS='OLD', IOSTAT=errCode)",
    "OPEN(UNIT=15, FILE=fileName(1:LEN_TRIM(fileName)), STATUS='OLD', &`r`n     &    IOSTAT=errCode)"
  )

  if ($updated -ne $content) {
    Set-Content -Path $FilePath -Value $updated
    Write-Info "Patched datcom.f input unit to avoid stdin reuse."
  }
}

function PatchDatcomSwriteFormat {
  param([string]$FilePath)
  if (-not (Test-Path $FilePath)) {
    return
  }
  $content = Get-Content -Path $FilePath -Raw
  $updated = $content

  if ($updated -notmatch 'CHARACTER\*240 FORMSTR') {
    $updated = $updated.Replace(
      "CHARACTER*4 FOR,FORM,FORSUB",
      "CHARACTER*4 FOR,FORM,FORSUB`r`n      CHARACTER*240 FORMSTR"
    )
  }

  if ($updated -notmatch 'FORMSTR\\s*=\\s*'' ''') {
    $updated = $updated.Replace(
      "          WRITE(6,FORM)(Z(J),J=1,LAST)",
      "          FORMSTR = ' '`r`n          DO 1225 I=1,NW`r`n 1225     FORMSTR(4*I-3:4*I)=FORM(I)`r`n          WRITE(6,FORMSTR)(Z(J),J=1,LAST)"
    )
  }

  if ($updated -ne $content) {
    Set-Content -Path $FilePath -Value $updated
    Write-Info "Patched datcom.f SWRITE format assembly for wasm runtime."
  }
}

$existingSources = Get-FortranSources -Dir $srcDir
if ($existingSources.Count -gt 0 -and -not $Force) {
  Write-Info "Fortran sources already present under build/datcom-src."
} else {
  $selectedUrl = $SourceUrl
  if (-not $selectedUrl) {
    $selectedUrl = $env:DATCOM_SOURCE_URL
  }

  if (-not $selectedUrl) {
    $downloadPage = "https://www.pdas.com/datcomdownload.html"
    Write-Info "Fetching download page $downloadPage"

    try {
      $response = Invoke-WebRequest -Uri $downloadPage -UseBasicParsing -Headers @{ "User-Agent" = $userAgent }
    } catch {
      Fail "Failed to fetch $downloadPage. Set DATCOM_SOURCE_URL or pass -SourceUrl."
    }

    if (-not $response.Content) {
      Fail "No content returned from $downloadPage. Set DATCOM_SOURCE_URL or pass -SourceUrl."
    }

    $matches = [regex]::Matches($response.Content, 'href\s*=\s*["''](?<url>[^"'']+)["'']', 'IgnoreCase')
    $candidates = @()
    foreach ($match in $matches) {
      $href = $match.Groups['url'].Value
      if ($href -match '(?i)datcom.*\.(zip|tar\.gz|tgz|tar)$') {
        try {
          $baseUri = [System.Uri]$downloadPage
          $absolute = [System.Uri]::new($baseUri, $href).AbsoluteUri
        } catch {
          $absolute = $href
        }
        $candidates += $absolute
      }
    }

    $candidates = @($candidates | Select-Object -Unique)
    if ($candidates.Count -eq 0) {
      Fail "Could not locate a DATCOM source archive link. Set DATCOM_SOURCE_URL or pass -SourceUrl."
    }

    $selectedUrl = $candidates[0]
    Write-Info "Found source URL: $selectedUrl"
  }

  if ($Force) {
    Get-ChildItem -Path $srcDir -Force -ErrorAction SilentlyContinue |
      Where-Object { $_.Name -ne "README.txt" } |
      Remove-Item -Recurse -Force -ErrorAction SilentlyContinue
  }

  New-Item -ItemType Directory -Path $buildDir -Force | Out-Null

  $fileName = $null
  try {
    $uri = [System.Uri]$selectedUrl
    $fileName = [System.IO.Path]::GetFileName($uri.AbsolutePath)
  } catch {
    $fileName = [System.IO.Path]::GetFileName($selectedUrl)
  }

  if ([string]::IsNullOrWhiteSpace($fileName)) {
    $fileName = "datcom-source"
  }
  $downloadPath = Join-Path $sourcesDir $fileName

  Write-Info "Downloading $selectedUrl"
  Invoke-WebRequest -Uri $selectedUrl -OutFile $downloadPath -UseBasicParsing -Headers @{ "User-Agent" = $userAgent }
  $hash = (Get-FileHash -Algorithm SHA256 -Path $downloadPath).Hash.ToLowerInvariant()
  Update-SourcesFile -SourceUrl $selectedUrl -Sha256 $hash

  $extractDir = Join-Path $buildDir "datcom-extract"
  if (Test-Path $extractDir) {
    Remove-Item $extractDir -Recurse -Force
  }
  New-Item -ItemType Directory -Path $extractDir -Force | Out-Null

  $lower = $selectedUrl.ToLowerInvariant().Split("?")[0]
  if ($lower.EndsWith(".zip")) {
    Expand-Archive -Path $downloadPath -DestinationPath $extractDir -Force
  } elseif ($lower.EndsWith(".tar.gz") -or $lower.EndsWith(".tgz") -or $lower.EndsWith(".tar")) {
    $tar = Get-Command tar -ErrorAction SilentlyContinue
    if (-not $tar) {
      Fail "tar not found for extracting $downloadPath."
    }
    & tar -xf $downloadPath -C $extractDir
    if ($LASTEXITCODE -ne 0) {
      Fail "tar extraction failed for $downloadPath."
    }
  } else {
    Fail "Unsupported archive type. Download the sources manually and place them under build/datcom-src."
  }

  Copy-Item -Path (Join-Path $extractDir "*") -Destination $srcDir -Recurse -Force

  $postExtract = Get-FortranSources -Dir $srcDir
  if ($postExtract.Count -eq 0) {
    Fail "No Fortran sources found after extraction. Check the downloaded archive."
  }

  Write-Info "Extracted sources into build/datcom-src."
}

$datcomPath = Join-Path $srcDir "datcom.f"
PatchDatcomBounds -FilePath $datcomPath
PatchDatcomFormats -FilePath $datcomPath
PatchDatcomScratch -FilePath $datcomPath
PatchDatcomInputUnit -FilePath $datcomPath
PatchDatcomSwriteFormat -FilePath $datcomPath

$runtime = $env:CONTAINER_RUNTIME
if (-not $runtime) {
  if (Get-Command docker -ErrorAction SilentlyContinue) {
    $runtime = "docker"
  } elseif (Get-Command podman -ErrorAction SilentlyContinue) {
    $runtime = "podman"
  }
}

if (-not $runtime) {
  Fail "Container runtime not found. Install Docker or Podman, or set CONTAINER_RUNTIME."
}

$image = $env:FLANG_WASM_IMAGE
if (-not $image) {
  $image = "ghcr.io/r-wasm/flang-wasm:main"
}

Write-Info "Pulling container image $image"
& $runtime pull $image
if ($LASTEXITCODE -ne 0) {
  Fail "$runtime pull failed."
}

Write-Info "Dependencies are ready."
Write-Info "Next: powershell -File scripts/build.ps1"
